import { resourceSeedStoreName } from '../../kernel/application.ts'
import type { ResourceStore } from '../../kernel/index.ts'
import { findHtmlStoreScript, pruneHtmlRuntimeNodes } from '../html.ts'
import { serializeResourceSeed } from './local-store.ts'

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
    this.#resourceStore.subscribe({ persistence: 'document' }, schedule, { signal: this.#controller.signal })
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

    const resourceSeedScript = findHtmlStoreScript(nextDocumentElement, resourceSeedStoreName)
    if (!resourceSeedScript) {
      throw new Error('未找到 LiteWiki Resource Seed 脚本，无法导出当前页面。')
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
    const resourceSeedScript = findHtmlStoreScript(document, resourceSeedStoreName)
    if (!resourceSeedScript) {
      throw new Error('未找到 LiteWiki Resource Seed 脚本，无法同步当前页面。')
    }
    resourceSeedScript.textContent = serializeResourceSeed(this.#resourceStore.exportRecords())
  }
}
