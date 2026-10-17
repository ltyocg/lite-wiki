import { type ApplicationResourceExporter, applicationResourceExporterCapability } from '../../application/index.ts'
import type { ApplicationManifest, ApplicationShellContribution } from '../../kernel/application-types.ts'
import { localizationCapability, resourceStoreCapability } from '../../kernel/application.ts'
import { PluginHost } from '../../kernel/plugin-host.ts'
import type { LiteWikiPlugin } from '../../kernel/plugin-types.ts'
import { bindCapability } from '../../kernel/plugin-types.ts'
import { sharedObjectRegistryCapability } from '../../kernel/shared-objects.ts'
import i18n from '../localization/i18n.ts'
import { HtmlResourceStorePersistence } from '../persistence/resource-adapters.ts'
import { saveApplicationHtml } from '../persistence/save-html.ts'
import { getApplicationRuntimeContext } from './application-runtime-context.ts'

export type ApplicationRuntime = {
  host: PluginHost
  manifest: ApplicationManifest
}

type PluginModule = {
  default?: LiteWikiPlugin
}

type ShellModule = {
  default?: ApplicationShellContribution['mount']
}

export async function startApplication(container: unknown = document.body): Promise<ApplicationRuntime> {
  const { manifest, moduleUrls, resourceStore, sharedObjects } = getApplicationRuntimeContext()
  const htmlPersistence = new HtmlResourceStorePersistence(resourceStore)
  htmlPersistence.start()
  await loadApplicationAssets(manifest, resourceStore, moduleUrls)

  const host = new PluginHost({
    capabilities: [
      bindCapability(localizationCapability, i18n),
      bindCapability(resourceStoreCapability, resourceStore),
      bindCapability(sharedObjectRegistryCapability, sharedObjects),
      bindCapability(applicationResourceExporterCapability, createApplicationResourceExporter(htmlPersistence)),
    ],
  })

  for (const pluginManifest of manifest.plugins) {
    const pluginModule = (await import(pluginManifest.entry)) as PluginModule
    const plugin = pluginModule.default
    if (!plugin) throw new Error(`插件入口没有导出默认插件：${pluginManifest.entry}`)
    host.register(plugin, pluginManifest)
  }
  await host.start()

  const shellModule = (await import(manifest.shell.entry)) as ShellModule
  if (typeof shellModule.default !== 'function') {
    throw new Error(`应用 Shell 必须提供默认导出：${manifest.shell.entry}`)
  }
  await shellModule.default({ container, host })

  return { host, manifest }
}

async function loadApplicationAssets(
  manifest: ApplicationManifest,
  resourceStore: import('../../kernel/resources/index.ts').ResourceStore,
  moduleUrls: Readonly<Record<string, string>>,
): Promise<void> {
  for (const asset of manifest.assets) {
    const record = resourceStore.read(asset.path)
    const url = moduleUrls[asset.path]
    if (!record || record.content.kind !== 'text' || !url) throw new Error(`未找到应用资源：${asset.path}`)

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
