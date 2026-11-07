# plugins/css-modules

CSS Module 服务，并声明 `text/css` 的编译 handler。

## 边界

- 不得反向依赖 Workspace UI 或 `scripts/`；协议类型在插件内就地声明（结构化兼容），由编译 Worker 加载时的形状校验和集成测试兜底。
- 与其他插件只通过公开 API 协作，不直接访问其他插件的内部实现。

## 约定

- 在 package.json `liteWiki.contentTypes` 声明 `text/css`，module 指向 handler worker 模块源文件（构建为自包含单文件）；handler 协议是导出 `compile(source, { contentType, path, purpose, title })` 的模块。
- `.module.css` 走 CSS Module 包装模块；`with { type: 'css' }` 的样式表执行语义由 Runtime 实现，见 `packages/runtime/AGENTS.md`。
