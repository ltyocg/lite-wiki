import {
  bootstrapMarkerName,
  liteWikiDataAttribute,
  type PluginHtmlDefinition,
  serializeApplicationHtmlDocument,
  type StoreItem,
  syncApplicationHtmlDocument
} from '@lite-wiki/core'
import { JSDOM } from 'jsdom'

export function buildHtml(
  items: readonly StoreItem[],
  bootScript: string,
  plugins: readonly PluginHtmlDefinition[],
  title = 'LiteWiki MVP'
): string {
  const dom = new JSDOM()
  try {
    const document = dom.window.document
    document.documentElement.lang = 'zh-CN'
    document.documentElement.setAttribute('data-theme', 'light dark')

    const charset = document.createElement('meta')
    charset.setAttribute('charset', 'UTF-8')
    const viewport = document.createElement('meta')
    viewport.name = 'viewport'
    viewport.content = 'width=device-width, initial-scale=1.0'
    const titleElement = document.createElement('title')
    titleElement.textContent = title
    document.head.append(charset, viewport, titleElement)

    const bootstrap = document.createElement('script')
    bootstrap.setAttribute(liteWikiDataAttribute, bootstrapMarkerName)
    bootstrap.type = 'module'
    bootstrap.textContent = bootScript.trim()
    document.body.append(bootstrap)
    // 渲染器通过全局 document 创建节点；构建宿主在渲染期间注入当前 JSDOM 文档，结束后恢复。
    const previousDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
    Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
    try {
      syncApplicationHtmlDocument(document, items, plugins)
    } finally {
      if (previousDescriptor) Object.defineProperty(globalThis, 'document', previousDescriptor)
      else Reflect.deleteProperty(globalThis, 'document')
    }
    return serializeApplicationHtmlDocument(document)
  } finally {
    dom.window.close()
  }
}
