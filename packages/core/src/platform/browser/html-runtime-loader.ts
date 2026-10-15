import {
  type ApplicationManifest,
  applicationManifestPath,
  type ApplicationResourceEntry,
  applicationResourcesSchemaVersion,
  applicationResourcesStoreName,
  modulePackSchemaVersion,
  modulePackStoreName,
} from '../../kernel/index.ts'
import { parseResourceUri } from '../../kernel/resources/resource-address.ts'
import {
  CompositeResourceStore,
  createTextResourceRecord,
  DraftOverlayResourceStore,
  MemoryResourceStore,
  type ResourceRecord,
} from '../resources/resource-store.ts'
import { setApplicationResourceStore } from './application-resource-context.ts'

type ApplicationResourcesData = {
  entries?: unknown
  schemaVersion?: unknown
}

type ModulePackData = {
  importMap?: {
    imports?: Record<string, string>
  }
  modules?: unknown
  schemaVersion?: unknown
}

export type HtmlRuntimeLoaderResult = {
  componentUrls: Readonly<Record<string, string>>
  resourceStore: CompositeResourceStore
}

const homeResourcePrefix = 'lw://home/'
const stateResourcePrefix = 'lw://state/'
const tempResourcePrefix = 'lw://temp/'

export async function startHtmlRuntime(): Promise<HtmlRuntimeLoaderResult> {
  const applicationResources = readApplicationResources()
  const modulePack = readModulePack()
  const applicationManifest = readApplicationManifest(applicationResources.entries)
  const runtimeComponents = applicationResources.entries.filter((entry) => !isRuntimeFile(entry.path))
  const runtimeFiles = applicationResources.entries.filter((entry) => isRuntimeFile(entry.path))
  const resourceStore = createResourceStore(runtimeComponents, runtimeFiles, modulePack.modules)
  setApplicationResourceStore(resourceStore)
  const componentUrls: Record<string, string> = {}
  const moduleUrls: Record<string, string> = {}
  const imports: Record<string, string> = {}

  for (const component of runtimeComponents)
    if (isImportableComponent(component))
      componentUrls[component.path] = URL.createObjectURL(new Blob([component.text], { type: component.type }))

  for (const module of modulePack.modules)
    if (isImportableComponent(module))
      moduleUrls[module.path] = URL.createObjectURL(new Blob([module.text], { type: module.type }))

  for (const [resourcePath, resourceUrl] of Object.entries(componentUrls)) imports[resourcePath] = resourceUrl
  for (const [modulePath, moduleUrl] of Object.entries(moduleUrls)) imports[modulePath] = moduleUrl

  for (const [specifier, modulePath] of Object.entries(modulePack.importMap?.imports ?? {})) {
    const targetUrl = moduleUrls[modulePath]
    if (!targetUrl) throw new Error(`未找到运行时依赖 ${specifier} 对应的模块 ${modulePath}`)
    imports[specifier] = targetUrl
  }

  installImportMap(imports)
  await loadApplicationAssets(applicationManifest, runtimeComponents, componentUrls)

  return { componentUrls, resourceStore }
}

function readApplicationResources(): { entries: ApplicationResourceEntry[] } {
  const element = findStoreScript(applicationResourcesStoreName, applicationResourcesSchemaVersion)
  const value = parseStoreJson(element, 'LiteWiki 应用资源包') as ApplicationResourcesData
  if (value.schemaVersion !== applicationResourcesSchemaVersion || !Array.isArray(value.entries)) {
    throw new Error(`LiteWiki 应用资源包版本或内容无效：${String(value.schemaVersion ?? 'unknown')}`)
  }
  return { entries: value.entries as ApplicationResourceEntry[] }
}

function readModulePack(): {
  importMap?: { imports?: Record<string, string> }
  modules: ApplicationResourceEntry[]
} {
  const element = findStoreScript(modulePackStoreName, modulePackSchemaVersion)
  const value = parseStoreJson(element, 'LiteWiki 模块包') as ModulePackData
  if (value.schemaVersion !== modulePackSchemaVersion || !Array.isArray(value.modules)) {
    throw new Error(`LiteWiki 模块包版本或内容无效：${String(value.schemaVersion ?? 'unknown')}`)
  }
  return {
    importMap: value.importMap,
    modules: value.modules as ApplicationResourceEntry[],
  }
}

function findStoreScript(storeName: string, schemaVersion: number): HTMLScriptElement {
  const element = [...document.scripts].find(
    (candidate) => candidate.type === 'application/json' && candidate.dataset.liteWikiStore === storeName,
  )
  if (!(element instanceof HTMLScriptElement)) throw new Error(`未找到 LiteWiki ${storeName} 数据包。`)
  if (element.dataset.schemaVersion !== String(schemaVersion)) {
    throw new Error(`LiteWiki ${storeName} 的 schema 版本无效：${element.dataset.schemaVersion ?? 'unknown'}`)
  }
  return element
}

function parseStoreJson(element: HTMLScriptElement, label: string): unknown {
  try {
    return JSON.parse(element.textContent ?? '{}') as unknown
  } catch (error) {
    throw new Error(`${label}解析失败。`, { cause: error })
  }
}

function readApplicationManifest(entries: readonly ApplicationResourceEntry[]): ApplicationManifest {
  const manifest = entries.find((entry) => entry.path === applicationManifestPath)
  if (!manifest) throw new Error(`未找到应用 Manifest：${applicationManifestPath}`)
  try {
    return JSON.parse(manifest.text) as ApplicationManifest
  } catch (error) {
    throw new Error(`应用 Manifest 解析失败：${applicationManifestPath}`, { cause: error })
  }
}

async function loadApplicationAssets(
  manifest: ApplicationManifest,
  components: readonly ApplicationResourceEntry[],
  componentUrls: Readonly<Record<string, string>>,
): Promise<void> {
  const componentByPath = new Map(components.map((component) => [component.path, component]))
  for (const asset of manifest.assets) {
    const component = componentByPath.get(asset.path)
    const url = componentUrls[asset.path]
    if (!component || !url) throw new Error(`未找到应用资源：${asset.path}`)

    if (asset.kind === 'stylesheet') {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = url
      document.head.appendChild(link)
      continue
    }

    await loadClassicScript(url, component.text, asset.path)
  }
}

async function loadClassicScript(url: string, source: string, path: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    if (location.protocol === 'file:') {
      if (!source) {
        reject(new Error(`无法读取应用资源源码：${path}`))
        return
      }
      script.textContent = source
      document.head.appendChild(script)
      resolve()
      return
    }
    script.src = url
    script.onload = () => resolve()
    script.onerror = () => reject(new Error(`无法加载应用资源：${path}`))
    document.head.appendChild(script)
  })
}

function installImportMap(imports: Readonly<Record<string, string>>): void {
  const importMapElement = document.createElement('script')
  importMapElement.type = 'importmap'
  importMapElement.textContent = JSON.stringify({ imports })
  document.head.appendChild(importMapElement)
  document.head.removeChild(importMapElement)
}

function createResourceStore(
  components: ApplicationResourceEntry[],
  files: ApplicationResourceEntry[],
  moduleEntries: ApplicationResourceEntry[],
): CompositeResourceStore {
  const layers = {
    drafts: new DraftOverlayResourceStore(),
    runtime: new MemoryResourceStore('runtime', toResourceRecords(files, 'runtime')),
    system: new MemoryResourceStore('system', toResourceRecords(components, 'system'), true),
    vendor: new MemoryResourceStore('vendor', toResourceRecords(moduleEntries, 'vendor'), true),
    home: new MemoryResourceStore('home', toResourceRecords(files, 'home')),
    state: new MemoryResourceStore('state', toResourceRecords(files, 'state')),
    temp: new MemoryResourceStore('temp', toResourceRecords(files, 'temp')),
  }
  const resourceStore = new CompositeResourceStore(layers)

  return resourceStore
}

function toResourceRecords(
  entries: readonly ApplicationResourceEntry[],
  targetLayer: 'runtime' | 'system' | 'vendor' | 'home' | 'state' | 'temp',
): ResourceRecord[] {
  return entries
    .filter((entry) => getResourceLayer(entry.path) === targetLayer)
    .map((entry) => {
      const component = entry as ApplicationResourceEntry
      return createTextResourceRecord(entry.path, entry.text, entry.type, {
        attributes: component.attributes,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      })
    })
}

function getResourceLayer(path: string): 'runtime' | 'system' | 'vendor' | 'home' | 'state' | 'temp' | null {
  const address = parseResourceUri(path)
  if (!address) return null
  if (address.host === 'vendor') return 'vendor'
  if (address.host === 'home') return isVariableResource(path) ? 'runtime' : 'home'
  if (address.host === 'state') return 'state'
  if (address.host === 'temp') return 'temp'
  return 'system'
}

function isVariableResource(path: string): boolean {
  return parseResourceUri(path)?.host === 'home' && path.endsWith('.json')
}

function isRuntimeFile(path: string): boolean {
  return (
    path.startsWith(stateResourcePrefix) || path.startsWith(tempResourcePrefix) || path.startsWith(homeResourcePrefix)
  )
}

function isImportableComponent(component: ApplicationResourceEntry): boolean {
  return (
    component.type === 'application/javascript' ||
    component.type === 'application/json' ||
    component.type === 'text/css'
  )
}
