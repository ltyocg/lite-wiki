import type { ResourceObserver, ResourceSnapshot, ResourceSnapshotStore } from './resources.ts'

/** HTML 运行时节点使用的统一标记属性。 */
export const liteWikiDataAttribute = 'data-lite-wiki'

/** HTML Resource Snapshot 节点的标记值。 */
export const resourceSnapshotStoreName = 'store'

/** HTML bootstrap 节点的标记值。 */
export const bootstrapMarkerName = 'bootstrap'

/** HTML ResourceId 列表降级节点的标记值。 */
export const resourceListNoscriptName = 'noscript'

/** 导出当前应用 HTML 时使用的文档标题。 */
export interface ApplicationHtmlExportOptions {
  /** 生成 HTML 文档的标题。 */
  title?: string
}

export class HtmlResourceStorePersistence {
  #scheduled = false
  #started = false
  #controller = new AbortController()
  #resourceStore: ResourceObserver & ResourceSnapshotStore

  constructor(resourceStore: ResourceObserver & ResourceSnapshotStore) {
    this.#resourceStore = resourceStore
  }

  start(): void {
    if (this.#started) return
    if (this.#controller.signal.aborted) this.#controller = new AbortController()
    this.#started = true
    const schedule = () => this.#schedule()
    this.#resourceStore.subscribe({}, schedule, { signal: this.#controller.signal })
    this.#sync()

    // 移动浏览器可能不触发 unload；pagehide 和 visibilitychange(hidden) 是最后两个可靠的落盘点。
    window.addEventListener('pagehide', () => this.flush(), { signal: this.#controller.signal })
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden') this.flush()
      },
      { signal: this.#controller.signal },
    )
  }

  stop(): void {
    this.#controller.abort()
    this.#started = false
  }

  flush(): void {
    this.#scheduled = false
    this.#sync()
  }

  createHtmlDocument(title: string): string {
    this.flush()
    return createApplicationHtmlDocument(this.#resourceStore, title)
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
    const snapshot = this.#resourceStore.exportPersistentSnapshot()
    const resourceSnapshotScript = ensureHtmlStoreScript(document, resourceSnapshotStoreName)
    resourceSnapshotScript.textContent = serializeResourceSnapshot(snapshot)
    ensureResourceListNoscript(document).replaceChildren(createResourceIdList(snapshot))
  }
}

/** 根据 Core 当前的 Resource Store 创建可恢复的应用 HTML。 */
export function createApplicationHtmlDocument(resourceStore: ResourceSnapshotStore, title: string): string {
  const nextDocumentElement = document.documentElement.cloneNode(true) as HTMLHtmlElement
  pruneHtmlRuntimeNodes(nextDocumentElement)

  const titleElement = nextDocumentElement.querySelector('head > title')
  if (titleElement) titleElement.textContent = title

  const snapshot = resourceStore.exportPersistentSnapshot()
  const resourceSnapshotScript = ensureHtmlStoreScript(nextDocumentElement, resourceSnapshotStoreName)
  resourceSnapshotScript.textContent = serializeResourceSnapshot(snapshot)
  ensureResourceListNoscript(nextDocumentElement).replaceChildren(createResourceIdList(snapshot))
  return `<!DOCTYPE html>\n${nextDocumentElement.outerHTML}`
}

export function serializeResourceSnapshot(snapshot: ResourceSnapshot): string {
  return JSON.stringify(snapshot)
}

/** 生成给无脚本环境使用的 ResourceId 列表；完整资源内容仍只保存在 store 中。 */
export function createResourceIdList(snapshot: ResourceSnapshot) {
  const list = document.createElement('ul')
  for (const root of snapshot) list.appendChild(document.createElement('li')).textContent = root.id
  return list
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

  const ownerDocument = root instanceof Document ? root : root.ownerDocument
  const body = root instanceof Document ? root.body : root.querySelector('body')
  if (!ownerDocument || !body) throw new Error(`HTML body not found; cannot create store: ${storeName}`)

  const script = ownerDocument.createElement('script')
  script.setAttribute(liteWikiDataAttribute, storeName)
  script.type = 'application/json'
  body.prepend(script)
  return script
}

export function ensureResourceListNoscript(root: Document | HTMLHtmlElement): HTMLElement {
  const existing = root.querySelector<HTMLElement>(`noscript[${liteWikiDataAttribute}="${resourceListNoscriptName}"]`)
  if (existing) return existing

  const ownerDocument = root instanceof Document ? root : root.ownerDocument
  const body = root instanceof Document ? root.body : root.querySelector('body')
  if (!ownerDocument || !body) throw new Error('HTML body not found; cannot create ResourceId noscript list.')

  const noscript = ownerDocument.createElement('noscript')
  noscript.setAttribute(liteWikiDataAttribute, resourceListNoscriptName)
  const bootstrap = body.querySelector<HTMLElement>(`script[${liteWikiDataAttribute}="${bootstrapMarkerName}"]`)
  if (bootstrap?.parentElement === body) bootstrap.after(noscript)
  else body.append(noscript)
  return noscript
}

export function pruneHtmlRuntimeNodes(root: ParentNode): void {
  const body = root.querySelector('body')
  if (!body) return

  // 只处理 body 的直接子节点：未标记节点属于运行时内容，深层节点不递归处理。
  // childNodes 是 live NodeList，边遍历边删除会跳过节点，必须先复制成静态数组。
  for (const child of [...body.childNodes])
    if (!(child instanceof Element) || !child.hasAttribute(liteWikiDataAttribute)) child.remove()
}

export function saveApplicationHtml(
  options: ApplicationHtmlExportOptions & { resourceStore: ResourceSnapshotStore },
): void {
  const title = options.title?.trim() || document.title || 'lite-wiki'
  const serializedHtml = createApplicationHtmlDocument(options.resourceStore, title)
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
