import { createRecordCatalog, createRuntimeModuleLoader, systemMainPath } from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { parseRuntimeStoreItems, prepareRuntimeResources } from './resources.ts'

const liteWikiDataAttribute = 'data-lite-wiki'
const resourceStoreName = 'store'

try {
  // 先让浏览器绘制静态 HTML，再进行快照解析和模块加载。
  await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
  await startLiteWiki()
} catch (error) {
  renderBootstrapError(error)
}
async function startLiteWiki(): Promise<void> {
  const items = parseRuntimeStoreItems(readHtmlJsonStore(resourceStoreName))
  const { records, moduleAliases } = prepareRuntimeResources(items)
  const catalog = createRecordCatalog(records, { moduleAliases })
  if (!catalog.read(systemMainPath)) throw new Error('Entry module not found: ' + systemMainPath)

  const runtimeModuleLoader = createRuntimeModuleLoader(catalog)
  runtimeInitializationApi.setRuntimeBridge(items, catalog, runtimeModuleLoader)

  const entryModule = await runtimeModuleLoader.import(systemMainPath)
  const start = entryModule.default
  if (typeof start !== 'function') {
    throw new Error('Core entry must default-export a startup function: ' + systemMainPath)
  }
  await start()
}

function renderBootstrapError(error: unknown): void {
  console.error(error)
  const pre = document.createElement('pre')
  pre.setAttribute('data-lite-wiki-bootstrap-error', '')
  pre.attributeStyleMap.set('white-space', 'pre-wrap')
  pre.attributeStyleMap.set('font-family', 'ui-monospace, SFMono-Regular, Consolas, monospace')
  pre.textContent = error instanceof Error ? (error.stack ?? error.message) : String(error)
  document.body.appendChild(pre)
}

function readHtmlJsonStore(storeName: string): unknown {
  const element = document.querySelector<HTMLScriptElement>(
    'script[' + liteWikiDataAttribute + '="' + CSS.escape(storeName) + '"][type="application/json"]'
  )
  if (!element) throw new Error('LiteWiki ' + storeName + ' store not found.')
  try {
    return JSON.parse(element.textContent ?? '{}')
  } catch (cause) {
    throw new Error('Failed to parse lite-wiki Store.', { cause })
  }
}
