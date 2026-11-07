# plugins/react

React 聚合插件——React Compiler 构建贡献（PluginBuildHook）、预览编译产物的 React 模块供给，并声明 `text/jsx`/`text/tsx` 的编译 handler。

## 边界

- 不得反向依赖 Workspace UI 或 `scripts/`；协议类型在插件内就地声明（结构化兼容），由编译 Worker 加载时的形状校验和集成测试兜底。
- 与其他插件只通过公开 API 协作，不直接访问其他插件的内部实现。

## 约定

- 在 package.json `liteWiki.contentTypes` 声明 `text/jsx` 与 `text/tsx`，module 指向 handler worker 模块源文件（构建为自包含单文件）；handler 协议是导出 `compile(source, { contentType, path, purpose, title })` 的模块。
- react 等宿主桥接说明符经编译请求的 hostModules 数据放行，由 Workspace UI 的渲染层在主线程解析；本插件负责预览编译产物的 React 模块供给。
