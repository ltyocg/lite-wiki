import type { ResourceRecord, ResourceStore } from './resources.ts'

/** 单一 HTML Resource Bundle 数据包；records 可以包含同一 id 的 bundled 和 document 记录。 */
export interface ResourceBundle {
  records: readonly ResourceRecord[]
}

/** 单一 HTML Resource Bundle 数据包的固定名称。 */
export const resourceBundleStoreName = 'resource-bundle'

/** 导出当前应用 HTML 时使用的文档标题。 */
export interface ApplicationHtmlExportOptions {
  /** 生成 HTML 文档的标题。 */
  title?: string
}

export class HtmlResourceStorePersistence {
  #scheduled = false
  #started = false
  #controller = new AbortController()
  #resourceStore: ResourceStore

  constructor(resourceStore: ResourceStore) {
    this.#resourceStore = resourceStore
  }

  start(): void {
    if (this.#started) return
    if (this.#controller.signal.aborted) this.#controller = new AbortController()
    this.#started = true
    const schedule = () => this.#schedule()
    this.#resourceStore.subscribe({ layer: 'document' }, schedule, { signal: this.#controller.signal })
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
    const resourceBundleScript = findHtmlStoreScript(document, resourceBundleStoreName)
    if (!resourceBundleScript) {
      throw new Error('LiteWiki Resource Bundle script not found; cannot sync the current page.')
    }
    resourceBundleScript.textContent = serializeResourceBundle(this.#resourceStore.exportRecords())
  }
}

/** 根据 Core 当前的 Resource Store 创建可恢复的应用 HTML。 */
export function createApplicationHtmlDocument(resourceStore: ResourceStore, title: string): string {
  const nextDocumentElement = document.documentElement.cloneNode(true) as HTMLHtmlElement
  pruneHtmlRuntimeNodes(nextDocumentElement)

  const titleElement = nextDocumentElement.querySelector('head > title')
  if (titleElement) titleElement.textContent = title

  const resourceBundleScript = findHtmlStoreScript(nextDocumentElement, resourceBundleStoreName)
  if (!resourceBundleScript) {
    throw new Error('LiteWiki Resource Bundle script not found; cannot export the current page.')
  }
  resourceBundleScript.textContent = serializeResourceBundle(resourceStore.exportRecords())
  return `<!DOCTYPE html>\n${nextDocumentElement.outerHTML}`
}

export function serializeResourceBundle(records: readonly ResourceRecord[]): string {
  const resourceBundle: ResourceBundle = {
    records,
  }
  // JSON 里的 </script> 会让浏览器提前闭合标签；把 < 转义成等价的 Unicode 转义序列后 JSON 语义不变，HTML 也安全。
  return JSON.stringify(resourceBundle).replace(/</g, '\\u003C')
}

export function findHtmlStoreScript(root: ParentNode, storeName: string): HTMLScriptElement | null {
  return (
    [...root.querySelectorAll<HTMLScriptElement>('script')].find(
      (candidate) => candidate.type === 'application/json' && candidate.dataset.liteWikiStore === storeName,
    ) ?? null
  )
}

export function pruneHtmlRuntimeNodes(root: ParentNode): void {
  // 导出的 HTML 必须回到可启动状态：title 和内联 bootstrap 之后的节点都是运行时注入的，裁掉后由下次启动重新生成。
  const titleElement = root.querySelector('head > title')
  if (titleElement) removeFollowingSiblings(titleElement)

  const bootstrapScriptElement = root.querySelector('script[data-lite-wiki-bootstrap][type="module"]')
  // 只有内联 bootstrap 之后的内容能确定是运行时注入的；外链脚本场景保守不裁剪。
  if (bootstrapScriptElement instanceof HTMLScriptElement && bootstrapScriptElement.src === '') {
    removeFollowingSiblings(bootstrapScriptElement)
  }
}

function removeFollowingSiblings(node: Node): void {
  while (node.nextSibling) node.nextSibling.remove()
}

export function saveApplicationHtml(options: ApplicationHtmlExportOptions & { resourceStore: ResourceStore }): void {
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
