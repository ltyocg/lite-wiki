# AGENTS.md — Wiki UI

默认应用主界面。[`src/ui/`](src/ui/) 放挂载入口、组件、界面逻辑、样式及其测试，插件级翻译资源放在 `src/locales/`。文档导航记录在浏览器片段地址。

- 默认打开文档 Bundle 中的第一个根文档；没有根文档时，打开按路径排序的第一个组件或样式文件。
- 文档、组件和样式的读写遵循 [Wiki Domain](../wiki-domain/AGENTS.md)；HTML 下载通过 `ApplicationHost`，给用户内容的导航入口是 `@lite-wiki/wiki-ui/link`。
- [`preview.ts`](src/ui/preview.ts) 从显式依赖的 `@lite-wiki/preview` 使用[预览编译契约](../../docs/subsystems/preview.md)。本轮挂载信号终止时卸载 React 根，组件内瞬态不跨重挂载保留。
- 组件直接导入同目录的同名 `.module.css`。共用 CSS 变量放 [`variables.css`](src/ui/variables.css)，随主界面挂载。优先使用 Chrome 原生控件。
