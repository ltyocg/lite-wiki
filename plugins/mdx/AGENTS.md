# AGENTS.md — Markdown / MDX

[`content-modules.ts`](src/content-modules.ts) 为 `text/markdown` 和 `text/mdx` 提供编译函数，调用时加载 [`mdx-handler.ts`](src/mdx-handler.ts)。

- 编译产物用 `@lite-wiki/mdx/components` 的 `useMDXComponents` 读取宿主提供的链接与图片组件；不要在 handler 中引入界面插件。
- 文档导入名和实体寻址由 [Wiki Domain](../wiki-domain/AGENTS.md) 定义；本包负责 Markdown / MDX 编译，不定义新的内容地址。
