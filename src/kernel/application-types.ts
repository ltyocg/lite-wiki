import type { PluginHost } from './plugin-host.ts'
import type { LiteWikiPlugin, PluginDependencyList, PluginId } from './plugin-types.ts'
import type { DraftResourceStore, ResourceAttributes, ResourceSnapshot } from './resources/resource-types.ts'

export type ApplicationResourceEntry = {
  attributes?: ResourceAttributes
  createdAt?: string
  path: string
  type: string
  text: string
  updatedAt?: string
}

export type ApplicationPluginManifest = {
  dependencies?: Readonly<Record<string, string>>
  entry: string
  id: PluginId
  requires?: PluginDependencyList
  version: string
}

export type ApplicationPluginDefinition = {
  assets?: readonly Pick<ApplicationAssetManifest, 'kind' | 'path'>[]
  dependencies?: Readonly<Record<string, string>>
  id: PluginId
  requires?: PluginDependencyList
  shell?: boolean
  version: string
}

export type ApplicationPluginModule = ApplicationPluginDefinition & LiteWikiPlugin

export type ApplicationAssetManifest = {
  kind: 'classic-script' | 'stylesheet'
  path: string
  pluginId: PluginId
}

export type ApplicationLocaleManifest = {
  locale: string
  namespace: string
  path: string
  pluginId: PluginId
}

export type ApplicationShellManifest = {
  entry: string
  pluginId: PluginId
}

export type ApplicationManifest = {
  assets: readonly ApplicationAssetManifest[]
  locales: readonly ApplicationLocaleManifest[]
  plugins: readonly ApplicationPluginManifest[]
  schemaVersion: 1
  shell: ApplicationShellManifest
}

export type ApplicationShellContext = {
  container: unknown
  host: PluginHost
}

export type ApplicationShellContribution = {
  mount(context: ApplicationShellContext): void | Promise<void>
}

export type DraftPersistenceAdapter = {
  clear(): Promise<void>
  save(snapshot: ResourceSnapshot): Promise<void>
}

export type WorkspaceHtmlSaveOptions = {
  documents: readonly unknown[]
  title: string
  userComponents: readonly unknown[]
  userStyles: readonly unknown[]
}

export type WorkspaceUiPlatformServices = {
  createDraftOverlay(): DraftResourceStore
  createDraftPersistenceAdapter(): DraftPersistenceAdapter
  saveWorkspaceHtml(options: WorkspaceHtmlSaveOptions): void
}
