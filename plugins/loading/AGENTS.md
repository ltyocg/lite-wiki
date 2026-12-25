# AGENTS.md — 加载遮罩

[`lifecycle.ts`](src/lifecycle.ts) 在插件激活时创建运行时遮罩和样式，并以手动 Popover 进入顶层；应用就绪或本轮中止时移除。遮罩和样式不属于静态 HTML 节点，不参与构建或下载时的 HTML 序列化。
