# plugins/mdx

MDX/Markdown 内容支持插件——内容编译 handler（`text/markdown` 与 `text/mdx`）和文档元素的 React Context。

## 边界

- 不得反向依赖 Wiki Shell 或 `scripts/`；handler 协议类型在插件内就地声明（结构化兼容），由编译 Worker 加载时的形状校验和集成测试兜底。
- 与其他插件只通过公开 API 协作，不直接访问其他插件的内部实现。

## 约定

- 在 package.json `liteWiki.contentTypes` 声明 `text/markdown` 与 `text/mdx`，module 指向 handler worker 模块源文件（构建为自包含单文件）。
- handler 协议：导出 `compile(source, { contentType, path, purpose, title })`。
- 编译产物由 `@lite-wiki/mdx/components` 的 `useMDXComponents` 读取宿主提供的链接与图片组件。
- Wiki Domain 依赖解析约定（documents 池按标题路径 + scope 包装）的编译实现由本插件提供。
