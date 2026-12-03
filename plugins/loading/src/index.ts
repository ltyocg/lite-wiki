import { adoptStyleSheet, definePlugin } from '@lite-wiki/core'

export default definePlugin({
  activate({ application, pluginId, signal }) {
    const view = application.document.defaultView
    if (!view) throw new Error('Loading plugin requires a document view.')
    const sheet = new view.CSSStyleSheet()
    // 通过 Core 的归属标记定位本插件的静态节点，不依赖 html.ts 的内部结构。
    // 用 adoptedStyleSheets 而不是 style 元素承载运行时状态，天然不进入文档序列化。
    sheet.replaceSync(`[data-lite-wiki-plugin="${pluginId}"] { display: none; }`)
    application.onReady(() => adoptStyleSheet(application.document, sheet, signal), { signal })
  }
})
