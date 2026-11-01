import { definePlugin } from '@lite-wiki/core'

export default definePlugin({
  activate(context) {
    const application = context.application
    const view = application.document.defaultView
    if (!view) throw new Error('Loading plugin requires a document view.')
    const sheet = new view.CSSStyleSheet()
    // 通过 Core 的归属标记定位本插件的静态节点，不依赖 html.ts 的内部结构。
    // 用 adoptedStyleSheets 而不是 style 元素承载运行时状态，天然不进入文档序列化。
    sheet.replaceSync(`body > [data-lite-wiki-plugin="${context.pluginId}"] { display: none; }`)
    const hide = () => {
      application.document.adoptedStyleSheets = [...application.document.adoptedStyleSheets, sheet]
    }
    const show = () => {
      application.document.adoptedStyleSheets = application.document.adoptedStyleSheets.filter((item) => item !== sheet)
    }
    const unsubscribe = application.onReady(hide, { signal: context.signal })
    const dispose = () => {
      unsubscribe()
      show()
    }
    context.signal.addEventListener('abort', dispose, { once: true })
    return { dispose }
  }
})
