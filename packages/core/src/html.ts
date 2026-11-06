import { assertPluginHtmlDefinition, assertPluginId, type PluginHtmlDefinition } from './plugins.ts'
import type { StoreItem, StorePersistence, StoreReader } from './resources.ts'

/** HTML 运行时节点使用的统一标记属性。 */
export const liteWikiDataAttribute = 'data-lite-wiki'

/** HTML Resource Snapshot 节点的标记值。 */
export const resourceSnapshotStoreName = 'store'

/** HTML bootstrap 节点的标记值。 */
export const bootstrapMarkerName = 'bootstrap'

/** 插件生成的持久化 HTML 节点及其归属标记。 */
export const pluginHtmlMarkerName = 'plugin-html'
export const pluginHtmlOwnerAttribute = 'data-lite-wiki-plugin'

/** 导出当前应用 HTML 时使用的文档标题。 */
export interface ApplicationHtmlExportOptions {
  /** 当前应用选择的插件；决定导出哪些静态 HTML 节点。 */
  plugins: readonly PluginHtmlDefinition[]
  /** 生成 HTML 文档的标题。 */
  title?: string
}

export class HtmlResourceStorePersistence {
  #scheduled = false
  #started = false
  #controller: AbortController
  readonly #resourceStore: StoreReader & StorePersistence
  readonly #plugins: readonly PluginHtmlDefinition[]
  readonly #document: Document

  constructor(
    resourceStore: StoreReader & StorePersistence,
    plugins: readonly PluginHtmlDefinition[],
    targetDocument: Document
  ) {
    this.#resourceStore = resourceStore
    this.#plugins = plugins
    this.#document = targetDocument
    this.#controller = this.#createController()
  }

  start(): void {
    if (this.#started) return
    if (this.#controller.signal.aborted) this.#controller = this.#createController()
    this.#started = true
    const schedule = () => this.#schedule()
    this.#resourceStore.subscribe({}, schedule, { signal: this.#controller.signal })
    this.#sync()

    // 移动浏览器可能不触发 unload；pagehide 和 visibilitychange(hidden) 是最后两个可靠的落盘点。
    this.#document.defaultView?.addEventListener('pagehide', () => this.flush(), { signal: this.#controller.signal })
    this.#document.addEventListener(
      'visibilitychange',
      () => {
        if (this.#document.visibilityState === 'hidden') this.flush()
      },
      { signal: this.#controller.signal }
    )
  }

  stop(): void {
    this.#scheduled = false
    this.#controller.abort()
    this.#started = false
  }

  flush(): void {
    this.#scheduled = false
    this.#sync()
  }

  createHtmlDocument(title: string): string {
    this.flush()
    return createApplicationHtmlDocument(this.#resourceStore, title, this.#plugins, this.#document)
  }

  #schedule(): void {
    // 同一同步批次内的多次写入合并成一次序列化；全量序列化 HTML 的开销不适合每次写都执行。
    if (this.#scheduled) return
    this.#scheduled = true
    queueMicrotask(() => {
      if (!this.#scheduled) return
      this.flush()
    })
  }

  #sync(): void {
    const items = this.#resourceStore.exportItems()
    syncApplicationHtmlDocument(this.#document, items, this.#plugins)
  }

  #createController(): AbortController {
    // DOM 监听器要求 signal 属于同一个 Window；不能把 Node 或其他文档的 signal 传入。
    const Controller = this.#document.defaultView?.AbortController ?? AbortController
    return new Controller()
  }
}

/** 根据 Core 当前的 Resource Store 创建可恢复的应用 HTML。 */
export function createApplicationHtmlDocument(
  resourceStore: StorePersistence,
  title: string,
  plugins: readonly PluginHtmlDefinition[],
  sourceDocument: Document
): string {
  const nextDocumentElement = sourceDocument.documentElement.cloneNode(true) as HTMLHtmlElement
  pruneHtmlRuntimeNodes(nextDocumentElement)

  const titleElement = nextDocumentElement.querySelector('head > title')
  if (titleElement) titleElement.textContent = title

  const items = resourceStore.exportItems()
  syncApplicationHtmlDocument(nextDocumentElement, items, plugins)
  return serializeApplicationHtmlDocument(nextDocumentElement)
}

/** 构建和运行时共用的 DOM 同步；当前文档中的 Store 文本始终保留原始 JSON。 */
export function syncApplicationHtmlDocument(
  root: Document | HTMLHtmlElement,
  items: readonly StoreItem[],
  plugins: readonly PluginHtmlDefinition[]
): void {
  ensureHtmlStoreScript(root, resourceSnapshotStoreName).textContent = JSON.stringify(items)
  syncPluginHtmlNodes(root, items, plugins)
}

/** 序列化为可重新打开的 HTML；script 的原始文本需要在此边界单独处理。 */
export function serializeApplicationHtmlDocument(root: Document | HTMLHtmlElement): string {
  const documentElement = root.nodeType === 9 ? (root as Document).documentElement : (root as HTMLHtmlElement)
  const serializedRoot = documentElement.cloneNode(true) as HTMLHtmlElement
  const store = findHtmlStoreScript(serializedRoot, resourceSnapshotStoreName)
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
function serializeHtmlContainer(element: Element, children: readonly string[]): string {
  const shell = (element.cloneNode(false) as Element).outerHTML
  const closingOffset = shell.lastIndexOf('</')
  return [shell.slice(0, closingOffset), ...children, shell.slice(closingOffset)].join('\n')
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

export function findHtmlStoreScript(root: ParentNode, storeName: string): HTMLScriptElement | null {
  for (const candidate of root.querySelectorAll<HTMLScriptElement>('script'))
    if (candidate.type === 'application/json' && candidate.getAttribute(liteWikiDataAttribute) === storeName)
      return candidate
  return null
}

/** 确保 HTML Resource Store 节点存在；插件可以重建 body 内容而不破坏持久化入口。 */
export function ensureHtmlStoreScript(root: Document | HTMLHtmlElement, storeName: string): HTMLScriptElement {
  const existing = findHtmlStoreScript(root, storeName)
  if (existing) return existing

  const ownerDocument = getHtmlOwnerDocument(root)
  const body = root.querySelector('body')
  if (!body) throw new Error(`HTML body not found; cannot create store: ${storeName}`)

  const script = ownerDocument.createElement('script')
  script.setAttribute(liteWikiDataAttribute, storeName)
  script.type = 'application/json'
  body.prepend(script)
  return script
}

/** 使用宿主文档重建插件节点，并清理失效归属。 */
export function syncPluginHtmlNodes(
  root: Document | HTMLHtmlElement,
  items: readonly StoreItem[],
  plugins: readonly PluginHtmlDefinition[]
): void {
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

function getHtmlOwnerDocument(root: Document | HTMLHtmlElement): Document {
  // Document.ownerDocument 为 null；使用 nodeType，避免依赖全局 Document 或跨 Window 的 instanceof。
  return root.nodeType === 9 ? (root as Document) : (root as HTMLHtmlElement).ownerDocument
}

export function pruneHtmlRuntimeNodes(root: ParentNode): void {
  const body = root.querySelector('body')
  if (!body) return

  // 只处理 body 的直接子节点：未标记节点属于运行时内容，深层节点不递归处理。
  // childNodes 是 live NodeList，边遍历边删除会跳过节点，必须先复制成静态数组。
  for (const child of Array.from(body.childNodes))
    if (child.nodeType !== 1 || !(child as Element).hasAttribute(liteWikiDataAttribute)) child.remove()
}

export function saveApplicationHtml(options: ApplicationHtmlExportOptions & { resourceStore: StorePersistence }): void {
  const title = options.title?.trim() || document.title || 'lite-wiki'
  const serializedHtml = createApplicationHtmlDocument(options.resourceStore, title, options.plugins, document)
  const downloadUrl = URL.createObjectURL(new Blob([serializedHtml], { type: 'text/html' }))
  const anchor = document.createElement('a')

  anchor.href = downloadUrl
  anchor.download = `${sanitizeDownloadName(title)}.html`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(downloadUrl)
}

function sanitizeDownloadName(title: string): string {
  const sanitizedTitle = title.replace(/[\\/:*?"<>|]+/g, '-').trim()
  return sanitizedTitle === '' ? 'lite-wiki' : sanitizedTitle
}
