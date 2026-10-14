import {
  type ApplicationManifest,
  applicationManifestPath,
  type ApplicationShellContribution,
  type LiteWikiPlugin,
  localizationCapabilityId,
  PluginHost,
  type ResourceStore,
  resourceStoreCapabilityId,
  workspaceSeedsCapabilityId,
  workspaceUiPlatformCapabilityId,
  type WorkspaceUiPlatformServices,
} from '../../kernel/index.ts'
import type {
  LiteWikiDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '../../plugins/wiki-domain/types.ts'
import i18n from '../localization/i18n.ts'
import { readWorkspaceSeeds } from '../persistence/local-store.ts'
import { createDraftPersistenceAdapter } from '../persistence/resource-adapters.ts'
import { saveLiteWikiHtml } from '../persistence/save-html.ts'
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

type ShellModule = Record<string, unknown>

export async function startApplication(container: unknown = document.body): Promise<ApplicationRuntime> {
  const resourceStore = getApplicationResourceStore()
  const manifestText = readText(resourceStore, applicationManifestPath)
  if (!manifestText) throw new Error(`未找到应用 Manifest：${applicationManifestPath}`)
  const manifest = JSON.parse(manifestText) as ApplicationManifest
  if (manifest.schemaVersion !== 1) throw new Error(`不支持的应用 Manifest 版本：${manifest.schemaVersion}`)

  const workspaceUiPlatform = createWorkspaceUiPlatform(resourceStore)
  const host = new PluginHost({
    kernelVersion: manifest.kernelVersion,
    capabilities: {
      [localizationCapabilityId]: i18n,
      [resourceStoreCapabilityId]: resourceStore,
      [workspaceSeedsCapabilityId]: readWorkspaceSeeds(),
      [workspaceUiPlatformCapabilityId]: workspaceUiPlatform,
    },
  })

  for (const pluginManifest of manifest.plugins) {
    const pluginModule = (await import(pluginManifest.entry)) as PluginModule
    const plugin = pluginModule.default ?? pluginModule.plugin
    if (!plugin) throw new Error(`插件入口没有导出默认插件：${pluginManifest.entry}`)
    host.register(plugin)
  }
  await host.start()

  const shellModule = (await import(manifest.shell.entry)) as ShellModule
  const mount = shellModule[manifest.shell.exportName]
  if (typeof mount !== 'function') {
    throw new Error(`应用 Shell 没有导出 ${manifest.shell.exportName}：${manifest.shell.entry}`)
  }
  await (mount as ApplicationShellContribution['mount'])({ container, host })

  return { host, manifest }
}

function createWorkspaceUiPlatform(resourceStore: ResourceStore): WorkspaceUiPlatformServices {
  return {
    createDraftOverlay() {
      return new DraftOverlayResourceStore()
    },
    createDraftPersistenceAdapter,
    saveWorkspaceHtml(options) {
      saveLiteWikiHtml(
        {
          documents: options.documents as LiteWikiDocument[],
          title: options.title,
          userComponents: options.userComponents as LiteWikiUserComponentEntity[],
          userStyles: options.userStyles as LiteWikiUserStyleEntity[],
        },
        resourceStore,
      )
    },
  }
}

function readText(store: ResourceStore, path: string): string | null {
  const content = store.read(path)
  return content?.kind === 'text' ? content.text : null
}
