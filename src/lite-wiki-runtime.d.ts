export interface LiteWikiComponent {
  path: string
  type: string
  text: string
}

export interface LiteWikiPluginManifest {
  id: string
  name: string
  version: string
  entry: string
  dependsOn?: string[]
  activatesOn?: string[]
  runtimeDependencies?: string[]
  description?: string
}

export type LiteWikiPluginStatus = 'discovered' | 'activated' | 'failed'

export interface LiteWikiPluginRecord {
  manifest: LiteWikiPluginManifest
  manifestPath: string
  status: LiteWikiPluginStatus
  error: string | null
}

export type LiteWikiRuntime = {
  listComponents(): LiteWikiComponent[]
  getComponent(path: string): LiteWikiComponent | null
  getText(path: string): string | null
  listPlugins(): LiteWikiPluginRecord[]
  getPlugin(pluginId: string): LiteWikiPluginRecord | null
}

export type LiteWikiPluginContext = {
  plugin: LiteWikiPluginManifest
  wiki: LiteWikiRuntime
  log: Pick<Console, 'info' | 'warn' | 'error'>
}

export type LiteWikiPluginModule = {
  activate?(context: LiteWikiPluginContext): void | Promise<void>
  deactivate?(): void | Promise<void>
}

declare const LiteWiki: LiteWikiRuntime

export default LiteWiki
