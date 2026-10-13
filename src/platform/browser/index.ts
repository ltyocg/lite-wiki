import {type ApplicationManifest, applicationManifestPath} from '../../kernel/index.ts'
import {parseResourceUri} from '../../kernel/resources/resource-address.ts'
import {CompositeResourceStore, createTextResourceRecord, DraftOverlayResourceStore, MemoryResourceStore, type ResourceRecord} from '../resources/resource-store.ts'
import {createRuntimePluginHost} from './runtime-plugin.ts'

type LiteWikiComponent = {
  createdAt?: string
  path: string
  previewSource?: string
  title?: string
  type: string
  text: string
  updatedAt?: string
}

type LiteWikiFile = {
  createdAt?: string
  path: string
  text: string
  type: string
  updatedAt?: string
}

type LiteWikiRuntimeState = {
  components: LiteWikiComponent[]
  deleteFile(path: string): void
  listFiles(prefix?: string): LiteWikiFile[]
  resourceStore: CompositeResourceStore
  writeFile(file: LiteWikiFile): void
  watchFile(path: string, listener: () => void): () => void
  watchFiles(listener: () => void): () => void
}

const runtimeModulePath = 'lw://system/runtime/lite-wiki.js'
const runtimeStateKeyDescription = 'lite-wiki.runtime-state'
const variableResourcePrefix = 'lw://variable/'
const workspaceResourcePrefix = 'lw://system/workspace/'
const componentResourcePrefix = 'lw://component/'
const styleResourcePrefix = 'lw://style/'

const componentsStoreSelector = createScriptSelector('lite-wiki:components-store', 'application/json')
const dependenciesStoreSelector = createScriptSelector('lite-wiki:dependencies-store', 'application/json')
const bootstrapScriptSelector = createScriptSelector('lite-wiki:bootstrap', 'module')

type LiteWikiDependencyStoreData = {
  modules?: LiteWikiComponent[]
  importMap?: {
    imports?: Record<string, string>
  }
}

resetHtml()
bootstrapLiteWiki().catch(renderBootstrapError)

function resetHtml() {
  const titleElement = document.head.querySelector('title')
  if (titleElement) {
    let nextHeadSibling = titleElement.nextSibling
    while (nextHeadSibling) {
      const nodeToRemove = nextHeadSibling
      nextHeadSibling = nextHeadSibling.nextSibling
      titleElement.parentNode?.removeChild(nodeToRemove)
    }
  }
  const bootstrapScriptElement = document.body.querySelector(bootstrapScriptSelector)
  if (!(bootstrapScriptElement instanceof HTMLScriptElement) || bootstrapScriptElement.src !== '') return
  let nextSibling = bootstrapScriptElement.nextSibling
  while (nextSibling) {
    const nodeToRemove = nextSibling
    nextSibling = nextSibling.nextSibling
    bootstrapScriptElement.parentNode?.removeChild(nodeToRemove)
  }
}

function createScriptSelector(className: string, type: string): string {
  return `script.${CSS.escape(className)}[type="${type}"]`
}

async function bootstrapLiteWiki() {
  const componentStoreElement = document.querySelector(componentsStoreSelector)
  if (!componentStoreElement) throw new Error('未找到 LiteWiki 组件仓库。')
  const dependencyStoreElement = document.querySelector(dependenciesStoreSelector)
  const componentEntries = JSON.parse(componentStoreElement.textContent ?? '[]') as LiteWikiComponent[]
  const applicationManifest = readApplicationManifest(componentEntries)
  const runtimeComponents = componentEntries.filter((component) => !isRuntimeFile(component.path))
  const runtimeFiles = componentEntries.filter((component) => isRuntimeFile(component.path))
  const dependencyStore = dependencyStoreElement
    ? (JSON.parse(dependencyStoreElement.textContent ?? '{}') as LiteWikiDependencyStoreData)
    : {}
  const runtimeState = createRuntimeState(runtimeComponents, runtimeFiles, dependencyStore.modules ?? [])
  const componentUrls: Record<string, string> = {}
  const dependencyUrls: Record<string, string> = {}
  const imports: Record<string, string> = {}

  setRuntimeState(runtimeState)
  const pluginHost = createRuntimePluginHost(runtimeState)
  await pluginHost.start()

  for (const component of runtimeComponents)
    if (isImportableComponent(component))
      componentUrls[component.path] = URL.createObjectURL(new Blob([component.text], { type: component.type }))

  for (const module of dependencyStore.modules ?? [])
    if (isImportableComponent(module))
      dependencyUrls[module.path] = URL.createObjectURL(new Blob([module.text], { type: module.type }))

  for (const [componentPath, componentUrl] of Object.entries(componentUrls)) imports[componentPath] = componentUrl

  for (const [dependencyPath, dependencyUrl] of Object.entries(dependencyUrls)) imports[dependencyPath] = dependencyUrl

  const runtimeModuleUrl = dependencyUrls[runtimeModulePath]
  if (!runtimeModuleUrl) {
    throw new Error(`未找到 LiteWiki 运行时模块 ${runtimeModulePath}`)
  }

  imports[runtimeModulePath] = runtimeModuleUrl

  for (const [specifier, modulePath] of Object.entries(dependencyStore.importMap?.imports ?? {})) {
    const targetUrl = dependencyUrls[modulePath]
    if (!targetUrl) {
      throw new Error(`未找到运行时依赖 ${specifier} 对应的模块 ${modulePath}`)
    }

    imports[specifier] = targetUrl
  }

  const importMapElement = document.createElement('script')
  importMapElement.type = 'importmap'
  importMapElement.textContent = JSON.stringify({ imports })
  document.head.appendChild(importMapElement)
  document.head.removeChild(importMapElement)
  await loadApplicationAssets(applicationManifest, runtimeComponents, componentUrls)
  main(componentUrls)
}

function readApplicationManifest(entries: readonly LiteWikiComponent[]): ApplicationManifest {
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
  components: readonly LiteWikiComponent[],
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
    } else {
      script.src = url
    }
    script.onload = () => resolve()
    script.onerror = () => reject(new Error(`无法加载应用资源：${path}`))
    document.head.appendChild(script)
  })
}

function createRuntimeState(
  components: LiteWikiComponent[],
  files: LiteWikiFile[],
  vendorModules: LiteWikiComponent[],
): LiteWikiRuntimeState {
  const layers = {
    drafts: new DraftOverlayResourceStore(),
    runtime: new MemoryResourceStore('runtime', toResourceRecords(files, 'runtime')),
    system: new MemoryResourceStore('system', toResourceRecords(components, 'system'), true),
    vendor: new MemoryResourceStore('vendor', toResourceRecords(vendorModules, 'vendor'), true),
    workspace: new MemoryResourceStore('workspace', toResourceRecords(files, 'workspace')),
  }
  const resourceStore = new CompositeResourceStore(layers)

  return {
    components,
    deleteFile(path) {
      if (!isVariableResource(path)) {
        throw new Error(`当前只允许删除 ${variableResourcePrefix} 下的文件：${path}`)
      }
      layers.runtime.deleteNow(path)
    },
    listFiles(prefix) {
      return resourceStore
        .list(prefix ? { prefix } : {})
        .map((metadata) => resourceToFile(resourceStore, metadata.address.canonicalUri))
        .filter((file): file is LiteWikiFile => file !== null)
    },
    resourceStore,
    writeFile(file) {
      if (!isVariableResource(file.path)) {
        throw new Error(`当前只允许写入 ${variableResourcePrefix} 下的文件：${file.path}`)
      }
      layers.runtime.writeNow(
        file.path,
        {
          kind: 'text',
          mimeType: file.type,
          text: file.text,
        },
        fileMetadata(file),
      )
    },
    watchFile(path, listener) {
      return resourceStore.subscribe({ paths: [path] }, listenerFromResourceEvent(listener))
    },
    watchFiles(listener) {
      return resourceStore.subscribe({}, listenerFromResourceEvent(listener))
    },
  }
}

function toResourceRecords(
  entries: readonly (LiteWikiComponent | LiteWikiFile)[],
  targetLayer: 'runtime' | 'system' | 'vendor' | 'workspace',
): ResourceRecord[] {
  return entries
    .filter((entry) => getResourceLayer(entry.path) === targetLayer)
    .map((entry) => {
      const component = entry as LiteWikiComponent
      return createTextResourceRecord(entry.path, entry.text, entry.type, {
        attributes: {
          ...(typeof component.title === 'string' ? { title: component.title } : {}),
          ...(typeof component.previewSource === 'string' ? { previewSource: component.previewSource } : {}),
        },
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      })
    })
}

function getResourceLayer(path: string): 'runtime' | 'system' | 'vendor' | 'workspace' | null {
  const address = parseResourceUri(path)
  if (!address) return null
  if (address.kind === 'variable') return 'runtime'
  if (address.kind === 'vendor') return 'vendor'
  if (address.kind === 'component' || address.kind === 'style') return 'workspace'
  return address.path.startsWith('workspace/') ? 'workspace' : 'system'
}

function resourceToFile(store: CompositeResourceStore, path: string): LiteWikiFile | null {
  const address = parseResourceUri(path)
  if (!address) return null
  const content = store.read(address)
  const metadata = store.stat(address)
  if (!metadata || !content || content.kind !== 'text') return null
  return {
    createdAt: metadata.createdAt,
    path: address.canonicalUri,
    text: content.text,
    type: content.mimeType,
    updatedAt: metadata.updatedAt,
  }
}

function fileMetadata(file: LiteWikiFile) {
  return {
    createdAt: file.createdAt,
    updatedAt: file.updatedAt,
  }
}

function listenerFromResourceEvent(listener: () => void) {
  return () => listener()
}

function isVariableResource(path: string): boolean {
  return parseResourceUri(path)?.kind === 'variable'
}

function isRuntimeFile(path: string): boolean {
  return (
    path.startsWith(workspaceResourcePrefix) ||
    path.startsWith(componentResourcePrefix) ||
    path.startsWith(styleResourcePrefix) ||
    path.startsWith(variableResourcePrefix)
  )
}

function setRuntimeState(runtimeState: LiteWikiRuntimeState) {
  ;(globalThis as Record<PropertyKey, unknown>)[Symbol.for(runtimeStateKeyDescription)] = runtimeState
}

function isImportableComponent(component: LiteWikiComponent): boolean {
  return (
    component.type === 'application/javascript' ||
    component.type === 'application/json' ||
    component.type === 'text/css'
  )
}

function renderBootstrapError(error: unknown) {
  console.error(error)
  const pre = document.createElement('pre')
  pre.style.whiteSpace = 'pre-wrap'
  pre.style.fontFamily = 'ui-monospace, SFMono-Regular, Consolas, monospace'
  pre.textContent = formatError(error)
  document.body.appendChild(pre)

  function formatError(error: unknown): string {
    return String(error instanceof Error ? (error.stack ?? error.message) : error)
  }
}

function main(componentUrls: Record<string, string>) {
  const entryVirtualPath = 'lw://system/main.js'
  const entryUrl = componentUrls[entryVirtualPath]
  if (!entryUrl) throw new Error(`未找到入口模块 ${entryVirtualPath}`)
  const entryScript = document.createElement('script')
  entryScript.type = 'module'
  entryScript.src = entryUrl
  document.body.appendChild(entryScript)
}
