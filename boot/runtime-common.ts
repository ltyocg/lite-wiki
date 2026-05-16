export const runtimeModulePath = '@runtime/lite-wiki.js'
export const runtimeStateKeyDescription = 'lite-wiki.runtime-state'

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

export type LiteWikiRuntimeState = {
  components: LiteWikiComponent[]
  componentMap: Map<string, LiteWikiComponent>
  plugins: LiteWikiPluginRecord[]
}

export function clonePluginManifest(manifest: LiteWikiPluginManifest): LiteWikiPluginManifest {
  return {
    ...manifest,
    dependsOn: manifest.dependsOn ? [...manifest.dependsOn] : [],
    activatesOn: manifest.activatesOn ? [...manifest.activatesOn] : [],
    runtimeDependencies: manifest.runtimeDependencies ? [...manifest.runtimeDependencies] : [],
  }
}

export function clonePluginRecord(plugin: LiteWikiPluginRecord): LiteWikiPluginRecord {
  return {
    manifest: clonePluginManifest(plugin.manifest),
    manifestPath: plugin.manifestPath,
    status: plugin.status,
    error: plugin.error,
  }
}

export function createRuntimeApi(runtimeState: LiteWikiRuntimeState): LiteWikiRuntime {
  return {
    listComponents() {
      return [...runtimeState.components]
    },
    getComponent(componentPath) {
      return runtimeState.componentMap.get(componentPath) ?? null
    },
    getText(componentPath) {
      const component = runtimeState.componentMap.get(componentPath)
      return component ? component.text : null
    },
    listPlugins() {
      return runtimeState.plugins.map(clonePluginRecord)
    },
    getPlugin(pluginId) {
      const plugin = runtimeState.plugins.find((candidate) => candidate.manifest.id === pluginId)
      return plugin ? clonePluginRecord(plugin) : null
    },
  }
}
