import type { RuntimeModuleLoader } from '@lite-wiki/runtime'
import { getApplicationRuntimeContext } from './application-runtime-context.ts'
import {
  type ApplicationResourceExporter,
  applicationResourceExporterCapability,
  type ApplicationShellContribution,
  resourceStoreCapability,
} from './application.ts'
import { initializeLocalization } from './localization.ts'
import { assertPluginId, bindCapability, type LiteWikiPlugin, PluginHost } from './plugin-host.ts'
import { HtmlResourceStorePersistence, saveApplicationHtml } from './resource-persistence.ts'
import type { ResourceStore } from './resource-store.ts'
import { createPluginResourcePath } from './resources.ts'

export type ApplicationRuntime = {
  host: PluginHost
  plugins: readonly LiteWikiPlugin[]
}
type PluginModule = {
  default?: LiteWikiPlugin
}

export async function startApplication(container: unknown = document.body): Promise<ApplicationRuntime> {
  initializeLocalization()
  const { resourceStore, runtimeModuleLoader } = getApplicationRuntimeContext()
  const plugins = await loadApplicationPlugins(resourceStore, runtimeModuleLoader)
  const htmlPersistence = new HtmlResourceStorePersistence(resourceStore)
  htmlPersistence.start()
  await loadApplicationAssets(plugins, resourceStore, runtimeModuleLoader)

  const host = new PluginHost({
    capabilities: [
      bindCapability(resourceStoreCapability, resourceStore),
      bindCapability(applicationResourceExporterCapability, createApplicationResourceExporter(htmlPersistence)),
    ],
  })

  for (const plugin of plugins) host.register(plugin)
  await host.start()

  const shellPlugin = resolveShellPlugin(plugins)
  const shellEntry = createPluginResourcePath(shellPlugin.id, 'layout.js')
  const shellModule = (await runtimeModuleLoader.import(shellEntry)) as {
    default?: ApplicationShellContribution['mount']
  }
  if (typeof shellModule.default !== 'function') {
    throw new Error(`应用 Shell 必须提供默认导出：${shellEntry}`)
  }
  await shellModule.default({ container, host })

  return { host, plugins }
}

async function loadApplicationPlugins(
  resourceStore: ResourceStore,
  runtimeModuleLoader: RuntimeModuleLoader,
): Promise<readonly LiteWikiPlugin[]> {
  const plugins: LiteWikiPlugin[] = []
  for (const entry of discoverPluginEntries(resourceStore)) {
    const pluginModule = (await runtimeModuleLoader.import(entry.path)) as PluginModule
    const plugin = pluginModule.default
    if (!plugin) throw new Error(`插件入口没有导出默认插件：${entry.path}`)
    if (plugin.id !== entry.pluginId) {
      throw new Error(`插件入口身份不一致：资源为 ${entry.pluginId}，导出为 ${plugin.id}`)
    }
    plugins.push(plugin)
  }
  return plugins
}

function discoverPluginEntries(resourceStore: ResourceStore): readonly { path: string; pluginId: string }[] {
  const suffix = '/index.js'
  const entries: { path: string; pluginId: string }[] = []
  for (const record of resourceStore.readRecords({ prefix: '$:/plugins/' })) {
    if (!record.id.endsWith(suffix)) continue
    const pluginId = record.id.slice('$:/plugins/'.length, -suffix.length)
    assertPluginId(pluginId)
    entries.push({ path: record.id, pluginId })
  }
  return entries.sort((left, right) => left.pluginId.localeCompare(right.pluginId))
}

async function loadApplicationAssets(
  plugins: readonly LiteWikiPlugin[],
  resourceStore: ResourceStore,
  runtimeModuleLoader: RuntimeModuleLoader,
): Promise<void> {
  for (const plugin of plugins) {
    for (const asset of plugin.assets ?? []) {
      const pluginPrefix = `$:/plugins/${plugin.id}/`
      if (!asset.path.startsWith(pluginPrefix)) {
        throw new Error(`插件资源不属于插件 ${plugin.id}：${asset.path}`)
      }
      const record = resourceStore.read(asset.path)
      if (!record || record.content.kind !== 'text') throw new Error(`未找到应用资源：${asset.path}`)
      const url = runtimeModuleLoader.createResourceUrl(asset.path)

      if (asset.kind === 'stylesheet') {
        const link = document.createElement('link')
        link.rel = 'stylesheet'
        link.href = url
        document.head.appendChild(link)
        continue
      }

      await loadClassicScript(url, record.content.text, asset.path)
    }
  }
}

function resolveShellPlugin(plugins: readonly LiteWikiPlugin[]): LiteWikiPlugin {
  const shellPlugins = plugins.filter((plugin) => plugin.shell === true)
  if (shellPlugins.length !== 1) {
    throw new Error(`应用必须且只能有一个 Shell，当前找到 ${shellPlugins.length} 个。`)
  }
  return shellPlugins[0]
}

async function loadClassicScript(url: string, source: string, id: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    if (location.protocol === 'file:') {
      if (!source) {
        reject(new Error(`无法读取应用资源源码：${id}`))
        return
      }
      script.textContent = source
      document.head.appendChild(script)
      resolve()
      return
    }
    script.src = url
    script.onload = () => resolve()
    script.onerror = () => reject(new Error(`无法加载应用资源：${id}`))
    document.head.appendChild(script)
  })
}

function createApplicationResourceExporter(htmlPersistence: HtmlResourceStorePersistence): ApplicationResourceExporter {
  return {
    saveHtml(options) {
      saveApplicationHtml({
        createDocument: (title) => htmlPersistence.createHtmlDocument(title),
        title: options.title,
      })
    },
  }
}
