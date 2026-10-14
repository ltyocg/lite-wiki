import type { PluginHost } from './plugin-host.ts'
import type { ResourceLayerStore, ResourceSnapshot } from './resources/resource-types.ts'

export const applicationManifestPath = 'lw://system/manifest/application.json'

export type ApplicationPluginManifest = {
  dependencies?: Readonly<Record<string, string>>
  entry: string
  id: string
  requires?: Readonly<Record<string, string>>
  version: string
}

export type ApplicationPluginDefinition = ApplicationPluginManifest & {
  assets?: readonly Pick<ApplicationAssetManifest, 'kind' | 'path'>[]
  shell?: Omit<ApplicationShellManifest, 'pluginId'>
}

export type ApplicationAssetManifest = {
  kind: 'classic-script' | 'stylesheet'
  path: string
  pluginId: string
}

export type ApplicationLocaleManifest = {
  locale: string
  namespace: string
  path: string
  pluginId: string
}

export type ApplicationShellManifest = {
  entry: string
  exportName: string
  pluginId: string
}

export type ApplicationManifest = {
  assets: readonly ApplicationAssetManifest[]
  kernelVersion: string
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
  createDraftOverlay(): ResourceLayerStore
  createDraftPersistenceAdapter(): DraftPersistenceAdapter
  saveWorkspaceHtml(options: WorkspaceHtmlSaveOptions): void
}
