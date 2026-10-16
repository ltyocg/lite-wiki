import type { ApplicationManifest, ApplicationResourceEntry } from '../../kernel/application-types.ts'
import { applicationManifestPath, modulePackSchemaVersion, modulePackStoreName } from '../../kernel/application.ts'
import { parseResourceUri } from '../../kernel/resources/index.ts'
import { readHtmlJsonStore } from '../html.ts'
import { readApplicationResourceEntries, readApplicationStateEntries } from '../persistence/local-store.ts'
import {
  CompositeResourceStore,
  createTextResourceRecord,
  MemoryResourceStore,
  type ResourceRecord,
} from '../resources/resource-store.ts'
import { setApplicationRuntimeContext } from './application-runtime-context.ts'

type ModulePackData = {
  importMap?: {
    imports?: Record<string, string>
  }
  modules?: unknown
  schemaVersion?: unknown
}

export type HtmlRuntimeLoaderResult = {
  componentUrls: Readonly<Record<string, string>>
}

export async function startHtmlRuntime(): Promise<HtmlRuntimeLoaderResult> {
  const applicationEntries = readApplicationResourceEntries()
  const applicationStateEntries = readApplicationStateEntries()
  const modulePack = readModulePack()
  const applicationManifest = readApplicationManifest(applicationEntries)
  const applicationModules = applicationEntries.filter((entry) => !isApplicationFile(entry.path))
  const resourceStore = createResourceStore(applicationEntries, applicationStateEntries, modulePack.modules)
  setApplicationRuntimeContext({ manifest: applicationManifest, resourceStore })
  const componentUrls: Record<string, string> = {}
  const moduleUrls: Record<string, string> = {}
  const imports: Record<string, string> = {}

  for (const component of applicationModules)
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
  await loadApplicationAssets(applicationManifest, applicationModules, componentUrls)

  return { componentUrls }
}

function readModulePack(): {
  importMap?: { imports?: Record<string, string> }
  modules: ApplicationResourceEntry[]
} {
  const value = readHtmlJsonStore<ModulePackData>(modulePackStoreName, 'LiteWiki 模块包')
  if (value.schemaVersion !== modulePackSchemaVersion || !Array.isArray(value.modules)) {
    throw new Error(`LiteWiki 模块包版本或内容无效：${String(value.schemaVersion ?? 'unknown')}`)
  }
  return {
    importMap: value.importMap,
    modules: value.modules as ApplicationResourceEntry[],
  }
}

function readApplicationManifest(entries: readonly ApplicationResourceEntry[]): ApplicationManifest {
  const manifest = entries.find((entry) => entry.path === applicationManifestPath)
  if (!manifest) throw new Error(`未找到应用 Manifest：${applicationManifestPath}`)

  let value: ApplicationManifest
  try {
    value = JSON.parse(manifest.text) as ApplicationManifest
  } catch (error) {
    throw new Error(`应用 Manifest 解析失败：${applicationManifestPath}`, { cause: error })
  }
  if (value.schemaVersion !== 1) throw new Error(`不支持的应用 Manifest 版本：${value.schemaVersion}`)
  return value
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
  applicationEntries: ApplicationResourceEntry[],
  applicationStateEntries: ApplicationResourceEntry[],
  moduleEntries: ApplicationResourceEntry[],
): CompositeResourceStore {
  const layers = {
    persistent: new MemoryResourceStore(
      'persistent',
      toResourceRecords([...applicationEntries, ...applicationStateEntries], 'persistent'),
    ),
    temp: new MemoryResourceStore('temp', toResourceRecords(applicationEntries, 'temp')),
    readonly: new MemoryResourceStore(
      'readonly',
      toResourceRecords([...applicationEntries, ...moduleEntries], 'readonly'),
      true,
    ),
  }
  const resourceStore = new CompositeResourceStore(layers)

  return resourceStore
}

function toResourceRecords(
  entries: readonly ApplicationResourceEntry[],
  targetLayer: 'readonly' | 'persistent' | 'temp',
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

function getResourceLayer(path: string): 'readonly' | 'persistent' | 'temp' | null {
  const address = parseResourceUri(path)
  if (!address) return null
  if (address.host === 'system' || address.host === 'vendor') return 'readonly'
  if (address.host === 'home' || address.host === 'state') return 'persistent'
  if (address.host === 'temp') return 'temp'
  return null
}

function isApplicationFile(path: string): boolean {
  const host = parseResourceUri(path)?.host
  return host === 'home' || host === 'state' || host === 'temp'
}

function isImportableComponent(component: ApplicationResourceEntry): boolean {
  return (
    component.type === 'application/javascript' ||
    component.type === 'application/json' ||
    component.type === 'text/css'
  )
}
