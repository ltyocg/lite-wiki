import type {LiteWikiComponent} from '#lite-wiki'

const entryVirtualPath = '$:/main.js'
const runtimeVirtualPath = '#lite-wiki'
const componentsStoreSelector = 'script.lite-wiki-components-store[type="application/json"]'
const importAliasesStoreSelector = 'script.lite-wiki-import-aliases[type="application/json"]'

try {
  bootstrapLiteWiki()
} catch (e) {
  console.error(e)
  const pre = document.createElement('pre')
  pre.style.whiteSpace = 'pre-wrap'
  pre.style.fontFamily = 'ui-monospace, SFMono-Regular, Consolas, monospace'
  pre.textContent = String(e instanceof Error ? e.stack ?? e.message : e)
  document.body.appendChild(pre)
}

function bootstrapLiteWiki() {
  const storeElement = document.querySelector(componentsStoreSelector)
  if (!storeElement) throw new Error('未找到 LiteWiki 组件仓库。')
  const aliasesStoreElement = document.querySelector(importAliasesStoreSelector)
  if (!aliasesStoreElement) throw new Error('未找到 LiteWiki import 别名仓库。')
  const components = JSON.parse(storeElement.textContent ?? '[]') as LiteWikiComponent[]
  const importAliases = JSON.parse(aliasesStoreElement.textContent ?? '{}') as Record<string, string>
  const imports: Record<string, string> = {}
  for (const component of components)
    if (component.type === 'application/javascript' || component.type === 'application/json' || component.type === 'text/css')
      imports[component.path] = URL.createObjectURL(new Blob([component.text], {type: component.type}))

  imports[runtimeVirtualPath] = createRuntimeModuleUrl()

  for (const [specifier, componentPath] of Object.entries(importAliases)) {
    const targetUrl = imports[componentPath]
    if (!targetUrl) {
      throw new Error(`未找到 import 别名 ${specifier} 对应的组件 ${componentPath}`)
    }

    imports[specifier] = targetUrl
  }

  const importMapElement = document.createElement('script')
  importMapElement.type = 'importmap'
  importMapElement.textContent = JSON.stringify({imports})
  document.head.appendChild(importMapElement)

  const entryUrl = imports[entryVirtualPath]
  if (!entryUrl) {
    throw new Error(`未找到入口模块 ${entryVirtualPath}`)
  }

  const entryScript = document.createElement('script')
  entryScript.type = 'module'
  entryScript.src = entryUrl
  document.body.appendChild(entryScript)
}

function createRuntimeModuleUrl(): string {
  const runtimeModuleSource = `
const storeElement = document.querySelector(${JSON.stringify(componentsStoreSelector)})
if (!storeElement) throw new Error('未找到 LiteWiki 组件仓库。')
const components = JSON.parse(storeElement.textContent ?? '[]')
const componentMap = new Map(components.map((component) => [component.path, component]))

const LiteWiki = {
  listComponents() {
    return [...components]
  },
  getComponent(componentPath) {
    return componentMap.get(componentPath) ?? null
  },
  getText(componentPath) {
    const component = componentMap.get(componentPath)
    return component ? component.text : null
  }
}

export default LiteWiki
`.trim()

  return URL.createObjectURL(new Blob([runtimeModuleSource], {type: 'application/javascript'}))
}
