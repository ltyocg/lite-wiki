# AGENTS.md — Wiki Shell

默认 Application Shell；[`mount.tsx`](src/mount.tsx) 挂载 React 界面，文档导航记录在浏览器片段地址。

- 默认打开文档 Bundle 中的第一个根文档；没有根文档时，打开按路径排序的第一个组件或样式文件。
- 文档、组件和样式的读写遵循 [Wiki Domain](../wiki-domain/AGENTS.md)；HTML 下载通过 `ApplicationHost`，给用户内容的导航入口是 `@lite-wiki/wiki-shell/link`。
- [`preview.ts`](src/preview.ts) 走 [Core 公开的预览编译契约](../../docs/subsystems/preview.md)。[`mount.tsx`](src/mount.tsx) 在本轮挂载信号终止时卸载 React 根，组件内瞬态不跨重挂载保留。
- 组件直接导入同目录的同名 `.module.css`。共用 CSS 变量放 [`variables.css`](src/variables.css)，随 Shell 挂载。优先使用 Chrome 原生控件。
