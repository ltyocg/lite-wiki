import type { ApplicationResourceEntry } from '../../kernel/application-types.ts'
import { applicationStateStoreName } from '../../kernel/application.ts'
import type { ResourceStore } from '../../kernel/index.ts'
import { findHtmlStoreScript, pruneHtmlRuntimeNodes } from '../html.ts'
import { serializeApplicationState } from './local-store.ts'

export class HtmlApplicationStatePersistence {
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
    this.#resourceStore.subscribe({ host: 'home' }, schedule, { signal: this.#controller.signal })
    this.#resourceStore.subscribe({ host: 'state' }, schedule, { signal: this.#controller.signal })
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

    const applicationStateScript = findHtmlStoreScript(nextDocumentElement, applicationStateStoreName)
    if (!applicationStateScript) {
      throw new Error('未找到 LiteWiki 应用状态脚本，无法导出当前页面。')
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
    const applicationStateScript = findHtmlStoreScript(document, applicationStateStoreName)
    if (!applicationStateScript) {
      throw new Error('未找到 LiteWiki 应用状态脚本，无法同步当前页面。')
    }
    applicationStateScript.textContent = serializeApplicationState(this.#readPersistentTextEntries())
  }

  #readPersistentTextEntries(): ApplicationResourceEntry[] {
    return [...this.#resourceStore.list({ host: 'home' }), ...this.#resourceStore.list({ host: 'state' })].flatMap(
      (metadata) => {
        const content = this.#resourceStore.read(metadata.address)
        if (!content) return []
        if (content.kind !== 'text') {
          throw new Error(`持久化资源必须是文本：${metadata.address.canonicalUri}`)
        }
        return [
          {
            attributes: metadata.attributes,
            createdAt: metadata.createdAt,
            path: metadata.address.canonicalUri,
            text: content.text,
            type: content.mimeType,
            updatedAt: metadata.updatedAt,
          },
        ]
      },
    )
  }
}
