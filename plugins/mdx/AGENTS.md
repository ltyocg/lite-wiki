# AGENTS.md — Markdown / MDX

[`mdx-handler.ts`](src/mdx-handler.ts) 编译 `text/markdown` 和 `text/mdx`，通过 [`package.json`](package.json) 的 `liteWiki.contentTypes` 声明。

- 编译产物用 `@lite-wiki/mdx/components` 的 `useMDXComponents` 读取宿主提供的链接与图片组件；不要在 handler 中引入界面插件。
- 文档导入名和实体寻址由 [Wiki Domain](../wiki-domain/AGENTS.md) 定义；本包负责 Markdown / MDX 编译，不定义新的内容地址。
