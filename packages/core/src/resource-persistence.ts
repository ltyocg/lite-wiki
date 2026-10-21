import type { ResourceBundle } from './application.ts'
import { resourceBundleStoreName } from './application.ts'
import type { ResourceStore } from './resource-store.ts'
import type { ResourceRecord } from './resources.ts'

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
    const nextDocumentElement = document.documentElement.cloneNode(true) as HTMLHtmlElement
    pruneHtmlRuntimeNodes(nextDocumentElement)

    const titleElement = nextDocumentElement.querySelector('head > title')
    if (titleElement) titleElement.textContent = title

    const resourceBundleScript = findHtmlStoreScript(nextDocumentElement, resourceBundleStoreName)
    if (!resourceBundleScript) {
      throw new Error('未找到 LiteWiki Resource Bundle 脚本，无法导出当前页面。')
    }
    return `<!DOCTYPE html>\n${nextDocumentElement.outerHTML}`
  }

  #schedule(): void {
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
      throw new Error('未找到 LiteWiki Resource Bundle 脚本，无法同步当前页面。')
    }
    resourceBundleScript.textContent = serializeResourceBundle(this.#resourceStore.exportRecords())
  }
}
export function serializeResourceBundle(records: readonly ResourceRecord[]): string {
  const resourceBundle: ResourceBundle = {
    records,
  }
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
  const titleElement = root.querySelector('head > title')
  if (titleElement) removeFollowingSiblings(titleElement)

  const bootstrapScriptElement = root.querySelector('script[data-lite-wiki-bootstrap][type="module"]')
  if (bootstrapScriptElement instanceof HTMLScriptElement && bootstrapScriptElement.src === '') {
    removeFollowingSiblings(bootstrapScriptElement)
  }
}

function removeFollowingSiblings(node: Node): void {
  while (node.nextSibling) node.nextSibling.remove()
}

export function saveApplicationHtml(options: { createDocument: (title: string) => string; title?: string }) {
  const title = options.title?.trim() || document.title || 'lite-wiki'
  const serializedHtml = options.createDocument(title)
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
