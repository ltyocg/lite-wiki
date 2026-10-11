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
  path: string
  text: string
  type: string
}

type LiteWikiRuntimeState = {
  componentMap: Map<string, LiteWikiComponent>
  components: LiteWikiComponent[]
  deleteFile(path: string): void
  fileMap: Map<string, LiteWikiFile>
  listFiles(prefix?: string): LiteWikiFile[]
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
  const runtimeComponents = componentEntries.filter((component) => !isRuntimeFile(component.path))
  const runtimeFiles = componentEntries.filter((component) => isRuntimeFile(component.path))
  const dependencyStore = dependencyStoreElement
    ? (JSON.parse(dependencyStoreElement.textContent ?? '{}') as LiteWikiDependencyStoreData)
    : {}
  const runtimeState = createRuntimeState(runtimeComponents, runtimeFiles)
  const componentUrls: Record<string, string> = {}
  const dependencyUrls: Record<string, string> = {}
  const imports: Record<string, string> = {}

  setRuntimeState(runtimeState)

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
  mainStyle(componentUrls)
  main(componentUrls)
}

function createRuntimeState(components: LiteWikiComponent[], files: LiteWikiFile[]): LiteWikiRuntimeState {
  const fileMap = new Map(files.map((file) => [file.path, file] as const))
  const listenersByPath = new Map<string, Set<() => void>>()
  const fileListeners = new Set<() => void>()

  return {
    componentMap: new Map(components.map((component) => [component.path, component])),
    components,
    deleteFile(path) {
      if (!path.startsWith(variableResourcePrefix)) {
        throw new Error(`当前只允许删除 ${variableResourcePrefix} 下的文件：${path}`)
      }
      if (!fileMap.delete(path)) return
      emitChange(path)
    },
    fileMap,
    listFiles(prefix) {
      return [...fileMap.values()]
        .filter((file) => (prefix ? file.path.startsWith(prefix) : true))
        .sort((left, right) => left.path.localeCompare(right.path))
    },
    writeFile(file) {
      if (!file.path.startsWith(variableResourcePrefix)) {
        throw new Error(`当前只允许写入 ${variableResourcePrefix} 下的文件：${file.path}`)
      }
      fileMap.set(file.path, file)
      emitChange(file.path)
    },
    watchFile(path, listener) {
      const listeners = listenersByPath.get(path) ?? new Set<() => void>()
      listeners.add(listener)
      listenersByPath.set(path, listeners)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          listenersByPath.delete(path)
        }
      }
    },
    watchFiles(listener) {
      fileListeners.add(listener)
      return () => {
        fileListeners.delete(listener)
      }
    },
  }

  function emitChange(path: string) {
    for (const listener of listenersByPath.get(path) ?? []) {
      listener()
    }
    for (const listener of fileListeners) {
      listener()
    }
  }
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

function mainStyle(componentUrls: Record<string, string>) {
  const entryUrl = componentUrls['lw://system/main.css']
  if (!entryUrl) return
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = entryUrl
  document.head.appendChild(link)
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
