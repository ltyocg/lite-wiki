# AGENTS.md — 加载遮罩

[`html.ts`](src/html.ts) 提供覆盖页面的静态节点，应用 `onReady` 后隐藏。

- 运行时通过 Core 的归属标记 `data-lite-wiki-plugin` 定位静态节点，不依赖 HTML 入口的内部结构。
- 用 `document.adoptedStyleSheets` 承载隐藏/显示状态，不用会进入 HTML 序列化的 `style` 元素。
