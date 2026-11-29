# packages/runtime

Boot 和 Core 共用的模块运行时和启动桥接协议，只接收最小形状的资源候选与模块别名，不解释快照或 Bundle 结构。

## 边界

- Runtime 不依赖 Boot、Core、插件或构建脚本。
- Runtime 只放 Boot 与 Core 共用的逻辑及其内部依赖；只属于单一宿主的逻辑移至对应包（模块 Worker 协议已移至 `core/src/preview/module-worker.ts`），插件与构建工具作为协议下游自由消费。
- Runtime 只使用调用方（Boot、Core）提供的模块别名，不按 Core 或插件目录推导公开路径。
- `createRecordCatalogFrom` 是 Boot 与 Core 共用的目录构建入口：候选资源带可选 `readonly` 标记，按“可写覆盖只读”选择生效版本，合并各来源别名（冲突抛错），并浅拷贝 `content` 隔离输入。
- `resolver` 导入属性 key 是协议保留 key，由 Runtime 剥离后再进入模块图。
- `createScope` 为临时目录提供独立的模块实例，目录外的资源与模块由父加载器解析和持有。

## 执行语义

- text/css 资源以 `with { type: 'css' }` 导入时由 Runtime 作为样式表模块执行：默认导出构造样式表，同一资源始终复用同一对象，文本热更新原地 replaceSync 不失效使用方。
- 样式表挂载由使用方以 `document.adoptedStyleSheets` 承接（原生 CSS Module 语义）；不绑定默认导出的裸副作用导入拿不到样式表引用，自然无作用。
- `with { type: 'text' }` 仍读取原始文本；`.module.css` 走 CSS Module 包装模块。
