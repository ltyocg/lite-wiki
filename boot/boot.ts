const entryVirtualPath = '$:/main.js'

try {
  bootstrapLiteWiki()
} catch (error) {
  console.error(error)
  const pre = document.createElement('pre')
  pre.style.whiteSpace = 'pre-wrap'
  pre.style.fontFamily = 'ui-monospace, SFMono-Regular, Consolas, monospace'
  pre.textContent = String(error instanceof Error ? error.stack ?? error.message : error)
  document.body.appendChild(pre)
}

function bootstrapLiteWiki() {
  const storeElement = document.querySelector('script.lite-wiki-components-store[type="application/json"]')
  if (!storeElement) {
    throw new Error('未找到 LiteWiki 组件仓库。')
  }

  const components = JSON.parse(storeElement.textContent ?? '[]') as LiteWikiComponent[]
  const componentMap = new Map(components.map((component) => [component.path, component]))
  const imports: Record<string, string> = {}

  for (const component of components) {
    if (component.type === 'application/javascript') {
      imports[component.path] = URL.createObjectURL(new Blob([component.text], { type: component.type }))
    }
  }

  window.LiteWiki = {
    listComponents() {
      return [...components]
    },
    getComponent(componentPath) {
      return componentMap.get(componentPath) ?? null
    },
    getText(componentPath) {
      const component = componentMap.get(componentPath)
      return component ? component.text : null
    },
    getJson(componentPath) {
      const component = componentMap.get(componentPath)
      if (!component) {
        return null
      }

      return JSON.parse(component.text)
    },
  }

  const importMapElement = document.createElement('script')
  importMapElement.type = 'importmap'
  importMapElement.textContent = JSON.stringify({ imports })
  document.head.appendChild(importMapElement)

  const entryUrl = imports[entryVirtualPath]
  if (!entryUrl) {
    throw new Error(`未找到入口模块 ${entryVirtualPath}`)
  }

  const entryScript = document.createElement('script')
  entryScript.type = 'module'
  entryScript.src = entryUrl
  document.body.appendChild(entryScript)

  window.addEventListener('pagehide', () => {
    for (const url of Object.values(imports)) {
      URL.revokeObjectURL(url)
    }
  }, { once: true })
}
