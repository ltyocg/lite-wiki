import {
  type ApplicationResourceExporter,
  applicationResourceExporterCapability,
  resourceOverlayStoreFactoryCapability,
  resourceSnapshotPersistenceFactoryCapability,
} from '../../application/index.ts'
import {
  type ApplicationManifest,
  applicationManifestPath,
  type ApplicationShellContribution,
  bindCapability,
  type LiteWikiPlugin,
  localizationCapability,
  PluginHost,
  type ResourceStore,
  resourceStoreCapability,
} from '../../kernel/index.ts'
import i18n from '../localization/i18n.ts'
import { createSnapshotPersistenceAdapter, HtmlApplicationStatePersistence } from '../persistence/resource-adapters.ts'
import { saveApplicationHtml } from '../persistence/save-html.ts'
import { DraftOverlayResourceStore } from '../resources/resource-store.ts'
import { getApplicationResourceStore } from './application-resource-context.ts'

export type ApplicationRuntime = {
  host: PluginHost
  manifest: ApplicationManifest
}

type PluginModule = {
  default?: LiteWikiPlugin
  plugin?: LiteWikiPlugin
}

type ShellModule = {
  default?: ApplicationShellContribution['mount']
}

export async function startApplication(container: unknown = document.body): Promise<ApplicationRuntime> {
  const resourceStore = getApplicationResourceStore()
  const manifestText = readText(resourceStore, applicationManifestPath)
  if (!manifestText) throw new Error(`未找到应用 Manifest：${applicationManifestPath}`)
  const manifest = JSON.parse(manifestText) as ApplicationManifest
  if (manifest.schemaVersion !== 1) throw new Error(`不支持的应用 Manifest 版本：${manifest.schemaVersion}`)
  const htmlPersistence = new HtmlApplicationStatePersistence(resourceStore.getLayer('persistent'))
  htmlPersistence.start()

  const host = new PluginHost({
    capabilities: [
      bindCapability(localizationCapability, i18n),
      bindCapability(resourceStoreCapability, resourceStore),
      bindCapability(resourceOverlayStoreFactoryCapability, {
        create: () => new DraftOverlayResourceStore(),
      }),
      bindCapability(resourceSnapshotPersistenceFactoryCapability, {
        create: createSnapshotPersistenceAdapter,
      }),
      bindCapability(applicationResourceExporterCapability, createApplicationResourceExporter(htmlPersistence)),
    ],
  })

  for (const pluginManifest of manifest.plugins) {
    const pluginModule = (await import(pluginManifest.entry)) as PluginModule
    const plugin = pluginModule.default ?? pluginModule.plugin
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

function createApplicationResourceExporter(
  htmlPersistence: HtmlApplicationStatePersistence,
): ApplicationResourceExporter {
  return {
    saveHtml(options) {
      saveApplicationHtml({
        createDocument: (title) => htmlPersistence.createHtmlDocument(title),
        title: options.title,
      })
    },
  }
}

function readText(store: ResourceStore, path: string): string | null {
  const content = store.read(path)
  return content?.kind === 'text' ? content.text : null
}
