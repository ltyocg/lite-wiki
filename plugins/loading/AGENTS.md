# AGENTS.md — 加载遮罩

[`html.ts`](src/html.ts) 提供默认隐藏的静态遮罩；[`lifecycle.ts`](src/lifecycle.ts) 的激活钩子在等待应用就绪时将其作为手动 Popover 放到顶层，并在 `onReady` 后退出顶层、恢复隐藏。

- 运行时通过 Core 的归属标记 `data-lite-wiki-plugin` 定位静态节点，不依赖 HTML 入口的内部结构。
- 静态遮罩带 `hidden`，只在脚本打开 Popover 时显示，不由媒体查询决定无脚本时的可见性。
