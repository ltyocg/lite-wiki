# AGENTS.md — Wiki UI

默认应用主界面。[`src/ui/`](src/ui/) 放挂载入口、组件、界面逻辑、样式及其测试，插件级翻译资源放在 `src/locales/`。文档导航记录在浏览器片段地址。

- 默认打开文档 Bundle 中的第一个根文档；没有根文档时，打开按路径排序的第一个组件或样式文件。
- 文档、组件和样式的读写遵循 [Wiki Domain](../wiki-domain/AGENTS.md)；HTML 下载通过 `ApplicationHost`，给用户内容的导航入口是 `@lite-wiki/wiki-ui/link`。
- 正文始终使用[页面加载器](src/ui/page-loader.ts)和必需的 `@lite-wiki/content-compiler`。[实时预览栏](src/ui/editor-preview.tsx)复用同一加载器，开关只控制草稿展示，不选择线程。离线设置列出本界面及其硬依赖声明的可选插件；编辑或有待应用草稿时不切换插件。
- 组件直接导入同目录的同名 `.module.css`。共用 CSS 变量放 [`variables.css`](src/ui/variables.css)，随主界面挂载。优先使用 Chrome 原生控件。
