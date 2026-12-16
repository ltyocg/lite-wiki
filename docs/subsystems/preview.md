# 内容模块与预览编译

[Core 的内容模块提供者契约](../../packages/core/src/content-modules.ts)允许插件提供源码或转译器。[Preview 插件](../../plugins/preview/AGENTS.md)负责收集依赖、选择转译器和检查循环，不定义文档、组件或样式的地址。

## 交付与入口

消费方在 `dependencies` 声明 `@lite-wiki/preview`，直接从[包的公开入口](../../plugins/preview/src/preview.ts)导入 `createPreviewEngine`。引擎、Worker、内容编译器和诊断翻译属于同一个插件 Bundle，无激活入口，不注册宿主服务。插件可随消费方构建，也可先独立安装到已有 HTML 再安装消费方；[离线补装步骤](../cookbook/adding-a-plugin.md#5-在已有的-minimal-html-中补装预览)。

提供者只依赖 `@lite-wiki/core/content-modules`，不必依赖 Preview。Minimal UI 和 TiddlyWiki UI 均不交付预览插件，默认 Wiki UI 通过硬依赖交付它。执行系统和插件代码的 Runtime Compiler 仍由平台提供，不随预览插件安装或卸载。

## 内容模块提供者

在[约定的 `content-modules` 入口](plugin-system.md#约定入口)用 `@lite-wiki/core/content-modules` 的 `definePluginContentModules` 默认导出一个函数。构建器检查默认导出的形状，不调用函数，并将模块地址写入 Manifest；Worker 加载它时不依赖插件激活。提供者使用不依赖页面的 API，避免通过 Core 总入口或其他宿主模块引入浏览器专用行为。

- 函数接收 `(request, snapshot)`。`kind: 'module'` 请求包含说明符、导入方和 `with` 属性；返回稳定、全局唯一的 `$:/` ID、源码、内容类型，以及可选的编译路径和标题。ID 用作编译产物的 Runtime 地址，同一快照内，同一 ID 应代表同一份内容。不能处理时返回 `null`。
- 入口请求没有导入方，由调用方指定的提供者处理。后续导入交给应用的提供者；两个提供者同时返回模块时视为冲突，不按注册顺序挑选。
- `with { resolver: 'name' }` 的含义由提供者解释，没有提供者处理该请求时直接报错。普通带 `type` 的导入仍由 Runtime 读取原资源；其他普通导入在无提供者处理时按 Runtime 规则寻址。
- 调用方可以为每个提供者传入可结构化克隆的只读快照，包括尚未保存的草稿。如何建立索引和读取源码是提供者自己的实现，例如 [Wiki Domain](../../plugins/wiki-domain/src/content-modules.ts) 在函数内部处理文档标题和组件路径。

## 编译扩展

同一个提供函数也可以响应 `{ kind: 'compiler', contentType, path }` 请求：按内容类型和编译路径决定是否返回 [`compile(source, options)`](../../packages/core/src/content-modules.ts)，不处理时返回 `null`。未指定编译路径时，`path` 为模块 ID。Preview 在需要转译时才查询；找不到编译器、或有多个提供者同时提供编译器，都在调用编译函数前报错。编译函数可同步或异步返回 JavaScript 源码，`options.purpose` 区分内容本体与预览配置。

转译缓存用编译函数的引用区分实现。编译行为不变时应复用同一个函数以命中缓存；如果快照中的配置改变了编译行为，应返回不同的函数以避免复用旧产物。

JavaScript 内容直接作为模块，`text/plain` 内容把原文作为字符串默认导出，都不查询编译器。普通 JavaScript、CSS、JSON 或 TXT 资源的 [Runtime 导入](module-runtime.md#寻址与导入)也不需要内容编译扩展。

## Worker 与主线程

- 调用方向[预览 Engine](../../plugins/preview/src/engine.ts)提交入口模块 ID、提供者 ID、快照和可选的组件预览配置。首次编译才创建 Worker。Engine 从当前 Store 的插件 Manifest 读取提供者入口，并补充 Runtime 资源与别名。`hostModules` 放行由主线程提供的裸说明符（如 `react`），不是要求 Worker 加载它们。
- Worker 的初始目录只包含平台编译模块、提供者及它们通过静态导入或字面量动态导入可达的资源和别名。共享依赖从 `$:/dependencies` 引用，同一资源在各自的 Loader 中求值；只在主线程使用的依赖不会传给 Worker。
- [Worker](../../plugins/preview/src/worker.ts) 按 ID 返回编译模块和可选的预览配置，或返回诊断。解析到的内容导入在编译结果中已经改写为目标 ID；主线程不重复运行领域解析器。转译缓存不保存寻址结果，下一次请求重新按快照解析。
- Wiki UI 用 [Runtime 子作用域](module-runtime.md#模块目录与作用域)加载结果并渲染。页面或主界面结束时关闭作用域并取消请求；Worker 代码目录变化时取消在途请求，下次编译重建 Worker。

验证入口：[编译器契约](../../plugins/preview/src/compiler.test.ts)、[Worker 取消和更新](../../plugins/preview/src/engine.test.ts)、[实际产物中的 Worker](../../scripts/built-runtime.test.ts)、[独立安装与重开](../../scripts/preview-installation.test.ts)。
