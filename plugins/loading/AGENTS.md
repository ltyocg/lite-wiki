# plugins/loading

启动加载遮罩：`html.ts` 提供覆盖页面的静态节点，应用 `onReady` 后隐藏。

## 约定

- 通过 Core 的归属标记（`data-lite-wiki-plugin`）定位本插件的静态节点，不依赖 `html.ts` 的内部结构。
- 运行时状态（隐藏/显示）用 `document.adoptedStyleSheets` 承载而不是 style 元素，天然不进入文档序列化。
