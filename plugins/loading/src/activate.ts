import { adoptStyleSheet, definePluginActivation } from '@lite-wiki/core'

export default definePluginActivation({
  activate({ application, pluginId, signal }) {
    const { document } = application
    const view = document.defaultView
    if (!view) throw new Error('Loading plugin requires a document view.')
    // 通过 Core 的归属标记定位本插件的静态节点，不依赖 html.ts 的内部结构。
    const selector = `[data-lite-wiki-plugin="${pluginId}"][role="status"]`
    const findOverlay = () => document.body.querySelector<HTMLElement>(`:scope > ${selector}`)
    const showOverlay = () => {
      const overlay = findOverlay()
      if (!overlay || overlay.hasAttribute('popover')) return
      overlay.setAttribute('popover', 'manual')
      overlay.showPopover()
    }
    // 持久化同步会替换静态节点；只在等待就绪时将新节点送入顶层。
    const observer = new view.MutationObserver(showOverlay)
    const releaseOverlay = () => {
      observer.disconnect()
      findOverlay()?.removeAttribute('popover')
      signal.removeEventListener('abort', releaseOverlay)
    }
    signal.addEventListener('abort', releaseOverlay, { once: true })
    observer.observe(document.body, { childList: true })
    showOverlay()

    // 用 adoptedStyleSheets 而不是 style 元素承载运行时状态，天然不进入文档序列化。
    const sheet = new view.CSSStyleSheet()
    sheet.replaceSync(`${selector} { display: none; }`)
    application.onReady(
      () => {
        adoptStyleSheet(document, sheet, signal)
        releaseOverlay()
      },
      { signal }
    )
  }
})
