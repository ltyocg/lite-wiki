# 预览编译

Core 的[编译契约](../../packages/core/src/preview/compiler.ts)按内容类型分发，收集实体依赖、作循环检查并返回编译结果。Core 不定义文档、组件或样式的业务地址；由调用方传入实体池，插件可扩展编译和寻址规则。

## 默认导入

JavaScript、普通 CSS、JSON 和 TXT 资源不需要插件声明 `dependencyResolver` 或 `contentTypes`。Worker 保留资源的导入说明符和 `type` 属性，主线程按 [Runtime 模块导入](module-runtime.md#寻址与导入)求值。JavaScript 实体直接作为模块，`text/plain` 实体把原文作为字符串默认导出；二者都不加载内容 handler。

## 编译扩展

领域寻址和额外内容编译（如 MDX、JSX/TSX、CSS Modules）使用以下可选声明，写在提供方 `package.json` 的 `liteWiki`，构建时进入插件 Manifest。每次编译请求通过 [Core 的收集接口](../../packages/core/src/preview/manifest.ts)从当前 Store 读取，扩展不需要由插件激活注册。

| 声明                 | 协议与职责                                                                                                                                               |
|----------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------|
| `importResolvers`    | resolver 名称数组。`with { resolver: '<名称>' }` 按名称选择实体池；编译底座编码说明符，再由宿主对应到编译结果。                                          |
| `contentTypes`       | `[{ contentType, module }]`；模块导出 `compile(source, { contentType, path, purpose, title })`，返回源码字符串或 Promise。`purpose` 区分实体和预览配置。 |
| `dependencyResolver` | 模块路径；模块导出 `resolveDependency(specifier, origin)`，按发起实体的池和路径解析，返回实体、样式目标或 `null`。                                       |

[应用构建](../../scripts/lib/plugin-build-definition.ts)校验名称格式和跨插件重名，最多允许一个领域依赖解析模块。带 `type` 的导入不交给该模块。handler 和依赖解析模块构建为自包含单文件，提供方在本包声明结构兼容的协议类型，不依赖 Core 的预览内部实现。Core 读取时校验声明，Worker 加载模块后校验所需导出。

## Worker 与主线程

- 预览 Worker 和编译核心是 Core 自带的 `$:/core/preview/worker.js`、`$:/core/preview/compiler.js`，不是插件声明。请求携带当前实体、实体池、可用资源及别名、样式和编译扩展；[Worker](../../packages/core/src/preview/worker.ts) 返回各池的编译模块、样式和可选预览配置，或可供 UI 显示的诊断，不挂载界面。
- `hostModules` 放行调用方明确提供的裸说明符（例如 `react`），由主线程解析；它不表示 Worker 加载宿主模块。Wiki Domain 的寻址以及文档标题路径见[领域约定](../../plugins/wiki-domain/AGENTS.md#导入约定)。
- [预览 Engine](../../packages/core/src/preview/engine.ts) 支持单次请求取消。需要更新 Worker 的资源目录时，旧请求被取消，下一次编译重建 Worker。Wiki Shell 从主线程执行结果，用 [Runtime 子作用域](module-runtime.md#模块目录与作用域)隔离编译产物，并用 Shell 的信号管理 Engine。

验证入口：[编译器契约](../../packages/core/src/preview/compiler.test.ts)、[Worker 取消和更新](../../packages/core/src/preview/engine.test.ts)、[实际构建矩阵](../../scripts/quality-matrix.test.ts)。
