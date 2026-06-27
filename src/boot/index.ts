type LiteWikiComponent = {
  path: string
  type: string
  text: string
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
}

const runtimeModulePath = '@runtime/lite-wiki.js'
const runtimePackageSpecifier = '#lite-wiki/runtime'
const runtimeStateKeyDescription = 'lite-wiki.runtime-state'
const persistedVarStoreKey = 'lite-wiki:var-files:v1'
const writableVarPrefix = '$:/var/'

const componentsStoreSelector = createScriptSelector(
  'lite-wiki:components-store',
  'application/json',
)
const dependenciesStoreSelector = createScriptSelector(
  'lite-wiki:dependencies-store',
  'application/json',
)
const localStoreSelector = createScriptSelector('lite-wiki:local-store', 'application/json')
const bootstrapScriptSelector = createScriptSelector('lite-wiki:bootstrap', 'module')

type LiteWikiImportMapData = {
  imports?: Record<string, string>
}

type LiteWikiDependencyStoreData = {
  modules?: LiteWikiComponent[]
  importMap?: LiteWikiImportMapData
}

type LiteWikiLocalStoreData = {
  files?: LiteWikiFile[]
}

type PersistedVarStoreData = {
  files?: LiteWikiFile[]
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
  if (!(bootstrapScriptElement instanceof HTMLScriptElement) || bootstrapScriptElement.src !== '')
    return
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
  const localStoreElement = document.querySelector(localStoreSelector)
  const components = JSON.parse(componentStoreElement.textContent ?? '[]') as LiteWikiComponent[]
  const dependencyStore = dependencyStoreElement
    ? (JSON.parse(dependencyStoreElement.textContent ?? '{}') as LiteWikiDependencyStoreData)
    : {}
  const localStore = localStoreElement
    ? (JSON.parse(localStoreElement.textContent ?? '{}') as LiteWikiLocalStoreData)
    : {}
  const runtimeState = createRuntimeState(components, [
    ...(Array.isArray(localStore.files) ? localStore.files : []),
    ...readPersistedVarFiles(),
  ])
  const componentUrls: Record<string, string> = {}
  const dependencyUrls: Record<string, string> = {}
  const imports: Record<string, string> = {}

  setRuntimeState(runtimeState)

  for (const component of components)
    if (isImportableComponent(component))
      componentUrls[component.path] = URL.createObjectURL(
        new Blob([component.text], { type: component.type }),
      )

  for (const module of dependencyStore.modules ?? [])
    if (isImportableComponent(module))
      dependencyUrls[module.path] = URL.createObjectURL(
        new Blob([module.text], { type: module.type }),
      )

  for (const [componentPath, componentUrl] of Object.entries(componentUrls))
    imports[componentPath] = componentUrl

  for (const [dependencyPath, dependencyUrl] of Object.entries(dependencyUrls))
    imports[dependencyPath] = dependencyUrl

  const runtimeModuleUrl = dependencyUrls[runtimeModulePath]
  if (!runtimeModuleUrl) {
    throw new Error(`未找到 LiteWiki 运行时模块 ${runtimeModulePath}`)
  }

  imports[runtimePackageSpecifier] = runtimeModuleUrl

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

function createRuntimeState(
  components: LiteWikiComponent[],
  files: LiteWikiFile[],
): LiteWikiRuntimeState {
  const fileMap = new Map(files.map((file) => [file.path, file] as const))
  const listenersByPath = new Map<string, Set<() => void>>()

  return {
    componentMap: new Map(components.map((component) => [component.path, component])),
    components,
    deleteFile(path) {
      if (!path.startsWith(writableVarPrefix)) {
        throw new Error(`当前只允许删除 ${writableVarPrefix} 下的文件：${path}`)
      }
      if (!fileMap.delete(path)) return
      persistVarFiles(fileMap)
      emitChange(path)
    },
    fileMap,
    listFiles(prefix) {
      return [...fileMap.values()]
        .filter((file) => (prefix ? file.path.startsWith(prefix) : true))
        .sort((left, right) => left.path.localeCompare(right.path))
    },
    writeFile(file) {
      if (!file.path.startsWith(writableVarPrefix)) {
        throw new Error(`当前只允许写入 ${writableVarPrefix} 下的文件：${file.path}`)
      }
      fileMap.set(file.path, file)
      persistVarFiles(fileMap)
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
  }

  function emitChange(path: string) {
    for (const listener of listenersByPath.get(path) ?? []) {
      listener()
    }
  }
}

function setRuntimeState(runtimeState: LiteWikiRuntimeState) {
  ;(globalThis as Record<PropertyKey, unknown>)[Symbol.for(runtimeStateKeyDescription)] =
    runtimeState
}

function readPersistedVarFiles(): LiteWikiFile[] {
  try {
    const value = window.localStorage.getItem(persistedVarStoreKey)
    if (!value) return []
    const parsedValue = JSON.parse(value) as PersistedVarStoreData
    return Array.isArray(parsedValue.files)
      ? parsedValue.files.filter(
          (file): file is LiteWikiFile =>
            Boolean(file) &&
            typeof file.path === 'string' &&
            typeof file.text === 'string' &&
            typeof file.type === 'string' &&
            file.path.startsWith(writableVarPrefix),
        )
      : []
  } catch {
    return []
  }
}

function persistVarFiles(fileMap: Map<string, LiteWikiFile>) {
  const files = [...fileMap.values()].filter((file) => file.path.startsWith(writableVarPrefix))
  window.localStorage.setItem(
    persistedVarStoreKey,
    JSON.stringify({
      files,
    } satisfies PersistedVarStoreData),
  )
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
  const entryUrl = componentUrls['$:/main.css']
  if (!entryUrl) return
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = entryUrl
  document.head.appendChild(link)
}

function main(componentUrls: Record<string, string>) {
  const entryVirtualPath = '$:/main.js'
  const entryUrl = componentUrls[entryVirtualPath]
  if (!entryUrl) throw new Error(`未找到入口模块 ${entryVirtualPath}`)
  const entryScript = document.createElement('script')
  entryScript.type = 'module'
  entryScript.src = entryUrl
  document.body.appendChild(entryScript)
}
