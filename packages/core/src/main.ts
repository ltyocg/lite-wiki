import { isTextMimeType, type RuntimeModuleLoader } from '@lite-wiki/runtime'
import type { ApplicationShellContribution } from './application.ts'
import { HtmlResourceStorePersistence, pruneHtmlRuntimeNodes } from './html.ts'
import { initializeLocalization } from './i18n.ts'
import { assertPluginId, type Plugin, PluginHost } from './plugins.ts'
import { createPluginResourcePath, isPluginResourceBundle, type StoreReader } from './resources.ts'
import { applicationRuntimeContext } from './runtime.ts'

/** 应用启动后可供 Shell 和宿主使用的运行时实例。 */
export type ApplicationRuntime = {
  host: PluginHost
  plugins: readonly Plugin[]
}

type PluginModule = {
  default?: Plugin
}

/** 读取应用插件、加载静态资源、启动插件宿主并挂载 Shell。 */
export default async function (): Promise<ApplicationRuntime> {
  // i18n 必须先于插件注册就绪：插件的 register 阶段就可能读取翻译。
  initializeLocalization()
  const { resourceStore, runtimeModuleLoader } = applicationRuntimeContext
  const plugins = await loadApplicationPlugins(resourceStore, runtimeModuleLoader)
  const htmlPersistence = new HtmlResourceStorePersistence(resourceStore, plugins, document)
  // 持久化要在任何写入方启动前就位，之后的 document 层变化才会被同步进 HTML。
  htmlPersistence.start()
  await loadApplicationAssets(plugins, resourceStore, runtimeModuleLoader)

  const host = new PluginHost()

  for (const plugin of plugins) host.register(plugin)
  await host.start()

  const shellPlugin = resolveShellPlugin(plugins)
  const shellEntry = resolvePluginModulePath(resourceStore, shellPlugin.id, 'layout')
  pruneHtmlRuntimeNodes(document)
  const shellModule = (await runtimeModuleLoader.import(shellEntry)) as {
    default?: ApplicationShellContribution['mount']
  }
  if (typeof shellModule.default !== 'function') {
    throw new Error(`Application Shell must provide a default export: ${shellEntry}`)
  }
  await shellModule.default({ host })
  // Shell 挂载完成后做一次懒同步，确保 Snapshot 节点存在。
  htmlPersistence.flush()

  return { host, plugins }
}

async function loadApplicationPlugins(
  resourceStore: StoreReader,
  runtimeModuleLoader: RuntimeModuleLoader
): Promise<readonly Plugin[]> {
  const plugins: Plugin[] = []
  for (const entry of discoverPluginEntries(resourceStore)) {
    const pluginModule = (await runtimeModuleLoader.import(entry.path)) as PluginModule
    const plugin = pluginModule.default
    if (!plugin) throw new Error(`Plugin entry has no default plugin export: ${entry.path}`)
    if (plugin.id !== entry.pluginId) {
      throw new Error(`Plugin entry identity mismatch: resource is ${entry.pluginId}, export is ${plugin.id}`)
    }
    plugins.push(plugin)
  }
  return plugins
}

function discoverPluginEntries(resourceStore: StoreReader): readonly { path: string; pluginId: string }[] {
  const entries: { path: string; pluginId: string }[] = []
  for (const bundle of resourceStore.listBundles()) {
    if (!isPluginResourceBundle(bundle)) continue
    const pluginId = bundle.title
    assertPluginId(pluginId)
    const entryPaths = bundle.entries
      .map((entry) => entry.id)
      .filter(
        (id) =>
          id === `$:/plugins/${pluginId}/index.js` ||
          id === `$:/plugins/${pluginId}/index.ts` ||
          id === `$:/plugins/${pluginId}/index.tsx`
      )
    if (entryPaths.length !== 1) {
      throw new Error(`Plugin bundle must contain exactly one index.js, index.ts or index.tsx entry: ${bundle.id}`)
    }
    const entryPath = entryPaths[0]
    if (!resourceStore.getResource(entryPath)) throw new Error(`Plugin bundle entry not found: ${entryPath}`)
    entries.push({ path: entryPath, pluginId })
  }
  // 按插件 ID 排序让入口发现顺序确定，无依赖关系时插件加载顺序稳定可复现。
  return entries.toSorted((left, right) => left.pluginId.localeCompare(right.pluginId))
}

function resolvePluginModulePath(resourceStore: StoreReader, pluginId: string, moduleName: string): string {
  const bundleId = `$:/plugins/${pluginId}`
  const extensions = ['.tsx', '.ts', '.js', '.jsx', '.mjs']
  for (const extension of extensions) {
    const resourcePath = createPluginResourcePath(pluginId, `${moduleName}${extension}`)
    if (resourceStore.getResource(resourcePath)) return resourcePath
  }
  throw new Error(`Application Shell module not found: ${bundleId}/${moduleName}`)
}

async function loadApplicationAssets(
  plugins: readonly Plugin[],
  resourceStore: StoreReader,
  runtimeModuleLoader: RuntimeModuleLoader
): Promise<void> {
  for (const plugin of plugins) {
    for (const asset of plugin.assets ?? []) {
      const pluginPrefix = `$:/plugins/${plugin.id}/`
      if (!asset.path.startsWith(pluginPrefix)) {
        throw new Error(`Asset does not belong to plugin ${plugin.id}: ${asset.path}`)
      }
      const record = resourceStore.getResource(asset.path)
      if (!record || !isTextMimeType(record.content.mimeType))
        throw new Error(`Application resource not found: ${asset.path}`)
      const url = runtimeModuleLoader.createResourceUrl(asset.path)

      if (asset.kind === 'stylesheet') {
        const link = document.createElement('link')
        link.rel = 'stylesheet'
        link.href = url
        document.head.appendChild(link)
        continue
      }

      await loadClassicScript(url, record.content.data, asset.path)
    }
  }
}

function resolveShellPlugin(plugins: readonly Plugin[]): Plugin {
  const shellPlugins = plugins.filter((plugin) => plugin.shell === true)
  if (shellPlugins.length !== 1) {
    throw new Error(`The application must have exactly one Shell, found ${shellPlugins.length}.`)
  }
  return shellPlugins[0]
}

async function loadClassicScript(url: string, source: string, id: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    // file: 协议下外链 blob: 脚本可能被浏览器拦截，改为内联源码执行。
    if (location.protocol === 'file:') {
      if (!source) {
        reject(new Error(`Unable to read application resource source: ${id}`))
        return
      }
      script.textContent = source
      document.head.appendChild(script)
      resolve()
      return
    }
    script.src = url
    script.addEventListener('load', () => resolve(), { once: true })
    script.addEventListener('error', () => reject(new Error(`Unable to load application resource: ${id}`)), {
      once: true
    })
    document.head.appendChild(script)
  })
}
