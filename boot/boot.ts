import type {LiteWikiComponent, LiteWikiPluginContext, LiteWikiPluginManifest, LiteWikiPluginModule, LiteWikiPluginRecord, LiteWikiRuntime} from '#lite-wiki'

const entryVirtualPath = '$:/main.js'
const pluginManifestDirectory = '$:/plugins/'
const pluginManifestFileName = '/plugin.json'
const runtimeVirtualPath = '#lite-wiki'
const runtimeStateKeyDescription = 'lite-wiki.runtime-state'
const componentsStoreSelector = 'script.lite-wiki-components-store[type="application/json"]'
const dependenciesStoreSelector = 'script.lite-wiki-dependencies-store[type="application/json"]'

type LiteWikiRuntimeState = {
  components: LiteWikiComponent[]
  componentMap: Map<string, LiteWikiComponent>
  plugins: LiteWikiPluginRecord[]
}

type LiteWikiImportMapData = {
  imports?: Record<string, string>
  scopes?: Record<string, Record<string, string>>
}

type LiteWikiDependencyStoreData = {
  modules?: LiteWikiComponent[]
  importMap?: LiteWikiImportMapData
}

void bootstrapLiteWiki().catch(renderBootstrapError)

async function bootstrapLiteWiki() {
  const componentStoreElement = document.querySelector(componentsStoreSelector)
  if (!componentStoreElement) throw new Error('未找到 LiteWiki 组件仓库。')
  const dependencyStoreElement = document.querySelector(dependenciesStoreSelector)
  const components = JSON.parse(componentStoreElement.textContent ?? '[]') as LiteWikiComponent[]
  const dependencyStore = dependencyStoreElement
    ? JSON.parse(dependencyStoreElement.textContent ?? '{}') as LiteWikiDependencyStoreData
    : {}
  const runtimeState = createRuntimeState(components)
  const componentUrls: Record<string, string> = {}
  const dependencyUrls: Record<string, string> = {}
  const imports: Record<string, string> = {}
  const scopes: Record<string, Record<string, string>> = {}

  setRuntimeState(runtimeState)

  for (const component of components)
    if (component.type === 'application/javascript' || component.type === 'application/json' || component.type === 'text/css')
      componentUrls[component.path] = URL.createObjectURL(new Blob([component.text], {type: component.type}))

  for (const module of dependencyStore.modules ?? [])
    if (module.type === 'application/javascript' || module.type === 'application/json' || module.type === 'text/css')
      dependencyUrls[module.path] = URL.createObjectURL(new Blob([module.text], {type: module.type}))

  for (const [componentPath, componentUrl] of Object.entries(componentUrls))
    imports[componentPath] = componentUrl

  imports[runtimeVirtualPath] = createRuntimeModuleUrl()

  for (const [specifier, modulePath] of Object.entries(dependencyStore.importMap?.imports ?? {})) {
    const targetUrl = resolveModuleUrl(modulePath, componentUrls, dependencyUrls)
    if (!targetUrl) {
      throw new Error(`未找到 import 别名 ${specifier} 对应的模块 ${modulePath}`)
    }

    imports[specifier] = targetUrl
  }

  for (const [scopePath, scopedAliases] of Object.entries(dependencyStore.importMap?.scopes ?? {})) {
    const scopeUrl = resolveModuleUrl(scopePath, componentUrls, dependencyUrls)
    if (!scopeUrl) {
      throw new Error(`未找到 import scope 对应的模块 ${scopePath}`)
    }

    scopes[scopeUrl] = {}

    for (const [specifier, modulePath] of Object.entries(scopedAliases)) {
      const targetUrl = resolveModuleUrl(modulePath, componentUrls, dependencyUrls)
      if (!targetUrl) {
        throw new Error(`未找到 scoped import ${specifier} 对应的模块 ${modulePath}`)
      }

      scopes[scopeUrl][specifier] = targetUrl
    }
  }

  const importMapElement = document.createElement('script')
  importMapElement.type = 'importmap'
  importMapElement.textContent = JSON.stringify({
    imports,
    ...(Object.keys(scopes).length > 0 ? {scopes} : {}),
  })
  document.head.appendChild(importMapElement)

  await activateStartupPlugins(runtimeState)

  const entryUrl = componentUrls[entryVirtualPath]
  if (!entryUrl) {
    throw new Error(`未找到入口模块 ${entryVirtualPath}`)
  }

  const entryScript = document.createElement('script')
  entryScript.type = 'module'
  entryScript.src = entryUrl
  document.body.appendChild(entryScript)
}

function resolveModuleUrl(
  modulePath: string,
  componentUrls: Record<string, string>,
  dependencyUrls: Record<string, string>,
): string | null {
  return componentUrls[modulePath] ?? dependencyUrls[modulePath] ?? null
}

function createRuntimeState(components: LiteWikiComponent[]): LiteWikiRuntimeState {
  const plugins = collectPluginRecords(components)
  const componentMap = new Map(components.map((component) => [component.path, component]))
  return {components, componentMap, plugins}
}

function collectPluginRecords(components: LiteWikiComponent[]): LiteWikiPluginRecord[] {
  const manifestComponents = components
    .filter((component) => component.path.startsWith(pluginManifestDirectory) && component.path.endsWith(pluginManifestFileName))
    .sort((a, b) => a.path.localeCompare(b.path))
  const plugins = manifestComponents.map((component) => ({
    manifest: parsePluginManifestComponent(component),
    manifestPath: component.path,
    status: 'discovered' as const,
    error: null,
  }))
  const pluginIds = new Set<string>()

  for (const plugin of plugins) {
    if (pluginIds.has(plugin.manifest.id)) {
      throw new Error(`存在重复的插件 id: ${plugin.manifest.id}`)
    }

    pluginIds.add(plugin.manifest.id)
  }

  return plugins
}

function parsePluginManifestComponent(component: LiteWikiComponent): LiteWikiPluginManifest {
  const parsedManifest = JSON.parse(component.text) as Partial<LiteWikiPluginManifest>
  if (typeof parsedManifest.id !== 'string' || parsedManifest.id.trim() === '') {
    throw new Error(`插件清单 ${component.path} 缺少有效的 id。`)
  }

  if (typeof parsedManifest.entry !== 'string' || parsedManifest.entry.trim() === '') {
    throw new Error(`插件清单 ${component.path} 缺少有效的 entry。`)
  }

  return {
    id: parsedManifest.id,
    name: typeof parsedManifest.name === 'string' && parsedManifest.name.trim() !== '' ? parsedManifest.name : parsedManifest.id,
    version: typeof parsedManifest.version === 'string' && parsedManifest.version.trim() !== '' ? parsedManifest.version : '0.0.0',
    entry: parsedManifest.entry,
    dependsOn: Array.isArray(parsedManifest.dependsOn)
      ? parsedManifest.dependsOn.filter((dependencyId): dependencyId is string => typeof dependencyId === 'string' && dependencyId.trim() !== '')
      : [],
    activatesOn: Array.isArray(parsedManifest.activatesOn)
      ? parsedManifest.activatesOn.filter((activation): activation is string => typeof activation === 'string' && activation.trim() !== '')
      : ['startup'],
    runtimeDependencies: Array.isArray(parsedManifest.runtimeDependencies)
      ? parsedManifest.runtimeDependencies.filter((specifier): specifier is string => typeof specifier === 'string' && specifier.trim() !== '')
      : [],
    description: typeof parsedManifest.description === 'string' ? parsedManifest.description : undefined,
  }
}

async function activateStartupPlugins(runtimeState: LiteWikiRuntimeState) {
  const runtimeApi = createRuntimeApi(runtimeState)

  for (const pluginRecord of resolveStartupPluginOrder(runtimeState.plugins)) {
    try {
      const importedModule = await import(pluginRecord.manifest.entry) as ImportedLiteWikiPluginModule
      const pluginModule = resolvePluginModule(importedModule)
      const pluginContext: LiteWikiPluginContext = {
        plugin: clonePluginManifest(pluginRecord.manifest),
        wiki: runtimeApi,
        log: createPluginLogger(pluginRecord.manifest.id),
      }

      await pluginModule.activate?.(pluginContext)
      pluginRecord.status = 'activated'
      pluginRecord.error = null
    } catch (error) {
      pluginRecord.status = 'failed'
      pluginRecord.error = formatError(error)
      console.error(`[plugin:${pluginRecord.manifest.id}] 激活失败`, error)
    }
  }
}

function resolveStartupPluginOrder(plugins: LiteWikiPluginRecord[]): LiteWikiPluginRecord[] {
  const allPluginIds = new Set(plugins.map((plugin) => plugin.manifest.id))
  const pendingPlugins = new Map(
    plugins
      .filter((plugin) => plugin.manifest.activatesOn?.includes('startup') ?? true)
      .map((plugin) => [plugin.manifest.id, plugin]),
  )
  const orderedPlugins: LiteWikiPluginRecord[] = []
  const resolvedPluginIds = new Set<string>()

  while (pendingPlugins.size > 0) {
    let progressed = false

    for (const plugin of [...pendingPlugins.values()].sort((a, b) => a.manifest.id.localeCompare(b.manifest.id))) {
      const missingDependency = plugin.manifest.dependsOn?.find((dependencyId) => !allPluginIds.has(dependencyId))
      if (missingDependency) {
        plugin.status = 'failed'
        plugin.error = `缺少依赖插件 ${missingDependency}`
        pendingPlugins.delete(plugin.manifest.id)
        progressed = true
        continue
      }

      if (plugin.manifest.dependsOn?.every((dependencyId) => resolvedPluginIds.has(dependencyId)) ?? true) {
        orderedPlugins.push(plugin)
        resolvedPluginIds.add(plugin.manifest.id)
        pendingPlugins.delete(plugin.manifest.id)
        progressed = true
      }
    }

    if (!progressed) {
      for (const plugin of pendingPlugins.values()) {
        plugin.status = 'failed'
        plugin.error = '检测到循环依赖或依赖链不可解析'
      }

      break
    }
  }

  return orderedPlugins
}

function createRuntimeApi(runtimeState: LiteWikiRuntimeState): LiteWikiRuntime {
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

function clonePluginRecord(plugin: LiteWikiPluginRecord): LiteWikiPluginRecord {
  return {
    manifest: clonePluginManifest(plugin.manifest),
    manifestPath: plugin.manifestPath,
    status: plugin.status,
    error: plugin.error,
  }
}

function clonePluginManifest(manifest: LiteWikiPluginManifest): LiteWikiPluginManifest {
  return {
    ...manifest,
    dependsOn: manifest.dependsOn ? [...manifest.dependsOn] : [],
    activatesOn: manifest.activatesOn ? [...manifest.activatesOn] : [],
    runtimeDependencies: manifest.runtimeDependencies ? [...manifest.runtimeDependencies] : [],
  }
}

function createPluginLogger(pluginId: string): Pick<Console, 'info' | 'warn' | 'error'> {
  return {
    info(...args) {
      console.info(`[plugin:${pluginId}]`, ...args)
    },
    warn(...args) {
      console.warn(`[plugin:${pluginId}]`, ...args)
    },
    error(...args) {
      console.error(`[plugin:${pluginId}]`, ...args)
    },
  }
}

function setRuntimeState(runtimeState: LiteWikiRuntimeState) {
  ;(globalThis as Record<PropertyKey, unknown>)[Symbol.for(runtimeStateKeyDescription)] = runtimeState
}

function createRuntimeModuleUrl(): string {
  const runtimeModuleSource = `
const runtimeState = globalThis[Symbol.for(${JSON.stringify(runtimeStateKeyDescription)})]
if (!runtimeState) throw new Error('未找到 LiteWiki 运行时状态。')

function clonePluginManifest(manifest) {
  return {
    ...manifest,
    dependsOn: manifest.dependsOn ? [...manifest.dependsOn] : [],
    activatesOn: manifest.activatesOn ? [...manifest.activatesOn] : [],
    runtimeDependencies: manifest.runtimeDependencies ? [...manifest.runtimeDependencies] : [],
  }
}

function clonePluginRecord(plugin) {
  return {
    manifest: clonePluginManifest(plugin.manifest),
    manifestPath: plugin.manifestPath,
    status: plugin.status,
    error: plugin.error,
  }
}

const LiteWiki = {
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
  }
}

export default LiteWiki
`.trim()

  return URL.createObjectURL(new Blob([runtimeModuleSource], {type: 'application/javascript'}))
}

function renderBootstrapError(error: unknown) {
  console.error(error)
  const pre = document.createElement('pre')
  pre.style.whiteSpace = 'pre-wrap'
  pre.style.fontFamily = 'ui-monospace, SFMono-Regular, Consolas, monospace'
  pre.textContent = formatError(error)
  document.body.appendChild(pre)
}

function formatError(error: unknown): string {
  return String(error instanceof Error ? error.stack ?? error.message : error)
}

type ImportedLiteWikiPluginModule = LiteWikiPluginModule & {
  default?: LiteWikiPluginModule
  plugin?: LiteWikiPluginModule
}

function resolvePluginModule(importedModule: ImportedLiteWikiPluginModule): LiteWikiPluginModule {
  if (importedModule.default && typeof importedModule.default === 'object') {
    return importedModule.default
  }

  if (importedModule.plugin && typeof importedModule.plugin === 'object') {
    return importedModule.plugin
  }

  return importedModule
}
