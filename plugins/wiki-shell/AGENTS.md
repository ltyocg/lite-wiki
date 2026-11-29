# plugins/wiki-shell

默认 Application Shell。使用 React 呈现文档目录、阅读视图和编辑表单，使用浏览器的片段地址记录导航。

- 文档、组件和样式的读写遵循 Wiki Domain 的资源契约，HTML 下载通过 Application Host。
- 编译请求走 Core 公开的 Worker API。已编译内容使用独立的 Runtime 模块作用域，共享宿主模块实例。
- `@lite-wiki/wiki-shell/link` 为用户内容提供可导航的文档链接。
- 组件直接导入同目录的同名 `.module.css`。共用 CSS 变量放在 `src/variables.css`，由 `src/mount.tsx` 随 Shell 挂载。优先使用 Chrome 原生控件。
