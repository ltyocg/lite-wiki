import {
  type LiteWikiComponent,
  type LiteWikiRuntimeState,
  runtimeModulePath,
  runtimeStateKeyDescription
} from './runtime-common.ts'

const entryVirtualPath = '$:/main.js'
const runtimeVirtualPath = '#lite-wiki'
const componentsStoreSelector = 'script.lite-wiki-components-store[type="application/json"]'
const dependenciesStoreSelector = 'script.lite-wiki-dependencies-store[type="application/json"]'
const bootstrapScriptSelector = 'script.lite-wiki-bootstrap[type="module"]'

type LiteWikiImportMapData = {
  imports?: Record<string, string>
}

type LiteWikiDependencyStoreData = {
  modules?: LiteWikiComponent[]
  importMap?: LiteWikiImportMapData
}

resetHtml()
void bootstrapLiteWiki().catch(renderBootstrapError)

function resetHtml() {
  const bootstrapScriptElement = document.body.querySelector(bootstrapScriptSelector)
  if (!(bootstrapScriptElement instanceof HTMLScriptElement) || bootstrapScriptElement.src !== '') return

  let nextSibling = bootstrapScriptElement.nextSibling
  while (nextSibling) {
    const nodeToRemove = nextSibling
    nextSibling = nextSibling.nextSibling
    bootstrapScriptElement.parentNode?.removeChild(nodeToRemove)
  }
}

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

  setRuntimeState(runtimeState)

  for (const component of components)
    if (component.type === 'application/javascript' || component.type === 'application/json' || component.type === 'text/css')
      componentUrls[component.path] = URL.createObjectURL(new Blob([component.text], {type: component.type}))

  for (const module of dependencyStore.modules ?? [])
    if (module.type === 'application/javascript' || module.type === 'application/json' || module.type === 'text/css')
      dependencyUrls[module.path] = URL.createObjectURL(new Blob([module.text], {type: module.type}))

  for (const [componentPath, componentUrl] of Object.entries(componentUrls))
    imports[componentPath] = componentUrl

  for (const [dependencyPath, dependencyUrl] of Object.entries(dependencyUrls))
    imports[dependencyPath] = dependencyUrl

  const runtimeModuleUrl = dependencyUrls[runtimeModulePath]
  if (!runtimeModuleUrl) {
    throw new Error(`未找到 LiteWiki 运行时模块 ${runtimeModulePath}`)
  }

  imports[runtimeVirtualPath] = runtimeModuleUrl

  for (const [specifier, modulePath] of Object.entries(dependencyStore.importMap?.imports ?? {})) {
    const targetUrl = dependencyUrls[modulePath]
    if (!targetUrl) {
      throw new Error(`未找到运行时依赖 ${specifier} 对应的模块 ${modulePath}`)
    }

    imports[specifier] = targetUrl
  }

  const importMapElement = document.createElement('script')
  importMapElement.type = 'importmap'
  importMapElement.textContent = JSON.stringify({
    imports,
  })
  document.head.appendChild(importMapElement)
  document.head.removeChild(importMapElement)

  const entryUrl = componentUrls[entryVirtualPath]
  if (!entryUrl) {
    throw new Error(`未找到入口模块 ${entryVirtualPath}`)
  }

  const entryScript = document.createElement('script')
  entryScript.type = 'module'
  entryScript.src = entryUrl
  document.body.appendChild(entryScript)
}

function createRuntimeState(components: LiteWikiComponent[]): LiteWikiRuntimeState {
  return {
    components,
    componentMap: new Map(components.map(component => [component.path, component])),
  }
}

function setRuntimeState(runtimeState: LiteWikiRuntimeState) {
  (globalThis as Record<PropertyKey, unknown>)[Symbol.for(runtimeStateKeyDescription)] = runtimeState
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
