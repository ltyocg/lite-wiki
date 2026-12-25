import { assertPluginId } from '../kernel/plugin-manifest.ts'
import type { StoreItem, StorePersistence, StoreReader } from '../kernel/resources.ts'
import { readStoreItemsRaw } from '../kernel/store-internal.ts'
import { assertPluginHtmlDefinition, type PluginHtmlDefinition } from './html-definition.ts'

/** HTML 运行时节点使用的统一标记属性。 */
export const liteWikiDataAttribute = 'data-lite-wiki'

/** HTML Resource Snapshot 节点的标记值。 */
const resourceSnapshotStoreName = 'store'

/** HTML bootstrap 节点的标记值。 */
export const bootstrapMarkerName = 'bootstrap'

/** 仅存在于服务端提供的页面，不能随 HTML 下载。 */
export const serverConnectionMetaName = 'lite-wiki-server'

const faviconMarkerName = 'favicon'
const faviconSelector = `head > link[${liteWikiDataAttribute}="${faviconMarkerName}"]`

/** 插件生成的持久化 HTML 节点及其归属标记。 */
const pluginHtmlMarkerName = 'plugin-html'
const pluginHtmlOwnerAttribute = 'data-lite-wiki-plugin'

/** 同步并订阅当前挂载轮次；中止信号后停止自动写回，仍可显式 flush。 */
export function startHtmlResourceStorePersistence(
  resourceStore: StoreReader & StorePersistence,
  plugins: readonly PluginHtmlDefinition[],
  targetDocument: Document,
  signal: AbortSignal
) {
  signal.throwIfAborted()
  let scheduled = false
  let lastFlushedRevision: number | undefined
  const readRevision = () =>
    'revision' in resourceStore && typeof resourceStore.revision === 'number' ? resourceStore.revision : undefined
  const flush = () => {
    scheduled = false
    syncApplicationFavicon(targetDocument, resourceStore)
    syncApplicationHtmlDocument(targetDocument, readStoreItemsRaw(resourceStore), plugins)
    lastFlushedRevision = readRevision()
  }
  const flushIfChanged = () => {
    const revision = readRevision()
    if (revision !== undefined && revision === lastFlushedRevision) return
    flush()
  }
  flush()

  const options = { signal }
  resourceStore.subscribe(() => {
    // 同一同步批次内的多次写入合并成一次序列化。
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      if (scheduled && !signal.aborted) flush()
    })
  }, options)

  // 移动浏览器可能不触发 unload；pagehide 和 visibilitychange(hidden) 是最后两个可靠的写回点。
  targetDocument.defaultView?.addEventListener('pagehide', flushIfChanged, options)
  targetDocument.addEventListener(
    'visibilitychange',
    () => {
      if (targetDocument.visibilityState === 'hidden') flushIfChanged()
    },
    options
  )

  return { flush }
}

/** 根据给定的物理快照创建可恢复的应用 HTML；插件 HTML 渲染器接收同一份快照。 */
export function createApplicationHtmlDocument(
  items: readonly StoreItem[],
  title: string,
  plugins: readonly PluginHtmlDefinition[],
  sourceDocument: Document
) {
  const nextDocumentElement = sourceDocument.documentElement.cloneNode(true) as HTMLHtmlElement
  pruneHtmlRuntimeNodes(nextDocumentElement)
  nextDocumentElement.querySelector(`head > meta[name="${serverConnectionMetaName}"]`)?.remove()
  const titleElement = nextDocumentElement.querySelector('head > title')
  if (titleElement) titleElement.textContent = title
  syncApplicationHtmlDocument(nextDocumentElement, items, plugins)
  return serializeDocumentRoot(nextDocumentElement)
}

/** 构建和运行时共用的 DOM 同步；当前文档中的 Store 文本始终保留原始 JSON。 */
export function syncApplicationHtmlDocument(
  root: Document | HTMLHtmlElement,
  items: readonly StoreItem[],
  plugins: readonly PluginHtmlDefinition[]
) {
  ensureHtmlStoreScript(root).textContent = JSON.stringify(items)
  syncPluginHtmlNodes(root, items, plugins)
}

function syncApplicationFavicon(document: Document, resourceStore: StoreReader) {
  const { head } = document
  if (!head) return

  const logo = resourceStore.getResource('$:/core/logo.svg')?.content
  const existing = document.querySelector<HTMLLinkElement>(faviconSelector)
  if (logo?.mimeType !== 'image/svg+xml') {
    existing?.remove()
    return
  }

  const href = `data:${logo.mimeType},${encodeURIComponent(logo.data)}`
  if (existing?.getAttribute('href') === href) return
  const link = existing ?? document.createElement('link')
  link.setAttribute(liteWikiDataAttribute, faviconMarkerName)
  link.rel = 'icon'
  link.type = logo.mimeType
  link.href = href
  if (!existing) head.append(link)
}

/** 序列化为可重新打开的 HTML；script 的原始文本需要在此边界单独处理。 */
export function serializeApplicationHtmlDocument(root: Document | HTMLHtmlElement) {
  const documentElement = root.nodeType === 9 ? (root as Document).documentElement : (root as HTMLHtmlElement)
  return serializeDocumentRoot(documentElement.cloneNode(true) as HTMLHtmlElement)
}

function serializeDocumentRoot(serializedRoot: HTMLHtmlElement) {
  // favicon 由运行时从 Store 重建，序列化时不再内嵌一份 SVG。
  serializedRoot.querySelector(faviconSelector)?.remove()
  const store = findHtmlStoreScript(serializedRoot)
  // HTML 序列化不会转义 script.textContent；JSON 中的 < 会影响 script tokenizer。
  // 只修改序列化副本，保持当前 DOM 中的 JSON 原文和插件渲染输入不变。
  if (store) store.textContent = (store.textContent ?? '').replace(/</g, '\\u003C')
  const sections = [...serializedRoot.children].map((section) => {
    const indentation = section.localName === 'head' ? '  ' : ''
    const children = [...section.children].map((element) => indentation + element.outerHTML)
    return serializeHtmlContainer(section, children)
  })
  return `<!DOCTYPE html>\n${serializeHtmlContainer(serializedRoot, sections)}\n`
}

/** 只拆分 html/head/body 的空壳，直接子元素的 outerHTML 保持完整。 */
function serializeHtmlContainer(element: Element, children: readonly string[]) {
  const emptyElementHtml = (element.cloneNode(false) as Element).outerHTML
  const closingOffset = emptyElementHtml.lastIndexOf('</')
  return [emptyElementHtml.slice(0, closingOffset), ...children, emptyElementHtml.slice(closingOffset)].join('\n')
}

function getPluginHtmlRenderers(plugins: readonly PluginHtmlDefinition[]) {
  const pluginIds = new Set<string>()
  for (const plugin of plugins) {
    assertPluginId(plugin.id)
    if (pluginIds.has(plugin.id)) throw new Error(`Duplicate HTML plugin ID: ${plugin.id}`)
    pluginIds.add(plugin.id)
    assertPluginHtmlDefinition(plugin)
  }
  // 入口发现顺序和 Build Host 的选择顺序可能不同；按 ID 排序使各环境输出顺序一致。
  return plugins
    .toSorted((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
    .map((plugin) => ({ pluginId: plugin.id, render: plugin.html }))
}

export function findHtmlStoreScript(root: ParentNode) {
  return root.querySelector<HTMLScriptElement>(
    `script[${liteWikiDataAttribute}="${resourceSnapshotStoreName}"][type="application/json"]`
  )
}

/** 确保 HTML Resource Store 节点存在；插件可以重建 body 内容而不破坏持久化入口。 */
export function ensureHtmlStoreScript(root: Document | HTMLHtmlElement) {
  const existing = findHtmlStoreScript(root)
  if (existing) return existing

  const ownerDocument = getHtmlOwnerDocument(root)
  const body = root.querySelector('body')
  if (!body) throw new Error('HTML body not found; cannot create store.')

  const script = ownerDocument.createElement('script')
  script.setAttribute(liteWikiDataAttribute, resourceSnapshotStoreName)
  script.type = 'application/json'
  body.prepend(script)
  return script
}

/** 使用宿主文档重建插件节点，并清理失效归属。 */
export function syncPluginHtmlNodes(
  root: Document | HTMLHtmlElement,
  items: readonly StoreItem[],
  plugins: readonly PluginHtmlDefinition[]
) {
  const renderers = getPluginHtmlRenderers(plugins)
  const ownerDocument = getHtmlOwnerDocument(root)
  const body = root.querySelector('body')
  if (!body) throw new Error('HTML body not found; cannot synchronize plugin HTML.')

  // 渲染器每次返回全新节点；旧节点连同多余或失效归属的节点统一移除后重建。
  for (const element of [...body.children].filter(
    (element) => element.getAttribute(liteWikiDataAttribute) === pluginHtmlMarkerName
  ))
    element.remove()

  for (const { pluginId, render } of renderers) {
    const elements = render(items)
    // 拒绝非数组返回值、非元素值和文档结构标签，保证序列化结果始终可以重新解析。
    if (!Array.isArray(elements))
      throw new Error(`Plugin ${pluginId} HTML renderer must return an array of HTMLElements.`)
    for (const element of elements) {
      if (!element || element.nodeType !== 1 || ['html', 'head', 'body'].includes(element.localName))
        throw new Error(`Plugin ${pluginId} HTML renderer must return an array of HTMLElements.`)
      // 渲染器用全局 document 创建节点；外来文档的节点收养进宿主文档后再挂载。
      const adopted = ownerDocument.adoptNode(element) as HTMLElement
      adopted.setAttribute(liteWikiDataAttribute, pluginHtmlMarkerName)
      adopted.setAttribute(pluginHtmlOwnerAttribute, pluginId)
      body.append(adopted)
    }
  }
}

function getHtmlOwnerDocument(root: Document | HTMLHtmlElement) {
  // Document.ownerDocument 为 null；使用 nodeType，避免依赖全局 Document 或跨 Window 的 instanceof。
  return root.nodeType === 9 ? (root as Document) : (root as HTMLHtmlElement).ownerDocument
}

export function pruneHtmlRuntimeNodes(root: ParentNode) {
  const body = root.querySelector('body')
  if (!body) return

  // 只处理 body 的直接子节点：未标记节点属于运行时内容，深层节点不递归处理。
  // childNodes 是 live NodeList，边遍历边删除会跳过节点，必须先复制成静态数组。
  for (const child of Array.from(body.childNodes))
    if (child.nodeType !== 1 || !(child as Element).hasAttribute(liteWikiDataAttribute)) child.remove()
}

/** 导出当前物理快照为可下载的 HTML。 */
export function saveApplicationHtml(options: {
  plugins: readonly PluginHtmlDefinition[]
  title?: string
  resourceStore: StorePersistence
}) {
  const title = options.title?.trim() || document.title || 'lite-wiki'
  const items = readStoreItemsRaw(options.resourceStore)
  const serializedHtml = createApplicationHtmlDocument(items, title, options.plugins, document)
  const downloadUrl = URL.createObjectURL(new Blob([serializedHtml], { type: 'text/html' }))
  const anchor = document.createElement('a')

  anchor.href = downloadUrl
  const downloadName = title.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'lite-wiki'
  anchor.download = `${downloadName}.html`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(downloadUrl)
}
