# AGENTS.md — 加载遮罩

[`html.ts`](src/html.ts) 提供启动首屏；[`activate.ts`](src/activate.ts) 在等待应用就绪时将其作为手动 Popover 放到顶层，并在 `onReady` 后退出顶层、隐藏遮罩。

- 运行时通过 Core 的归属标记 `data-lite-wiki-plugin` 定位静态节点，不依赖 HTML 入口的内部结构。
- 禁用脚本时由 `scripting` 媒体查询隐藏遮罩，避免运行时重建静态节点时误启用隐藏样式。
- 用 `document.adoptedStyleSheets` 承载隐藏/显示状态，不用会进入 HTML 序列化的 `style` 元素。
