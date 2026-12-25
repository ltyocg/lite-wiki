# 内容编译与实时预览

[Core 的内容模块提供者契约](../../packages/core/src/content-modules.ts)允许插件提供源码或转译器。[内容编译器](../../plugins/content-compiler/AGENTS.md)负责收集依赖、选择转译器和检查循环，不定义文档、组件或样式的地址。

## 交付与入口

Wiki UI 硬依赖 `@lite-wiki/content-compiler`，首次需要编译正文时调用 [`createContentCompiler`](../../plugins/content-compiler/src/content-compiler.ts)。Markdown、MDX 和组件总是走相同的渲染路径，包括链接、图片、组件属性与 CSS Modules；TXT 保持原文，样式文件显示 CSS。内容编译失败时显示诊断，不把源码当作渲染结果。

提供者只依赖 `@lite-wiki/core/content-modules`，无需依赖编译器或 Worker 执行器。Minimal UI 和 TiddlyWiki UI 不交付内容编译器；其他需要它的消费方可独立安装，见[离线补装示例](../cookbook/adding-a-plugin.md#5-在已有的-minimal-html-中补装内容编译器)。[Runtime Compiler](module-runtime.md#寻址与导入) 仍随平台交付，但启动这两个预编译界面无需执行它。

## 编辑器实时预览

[草稿预览栏](../../plugins/wiki-ui/src/ui/editor-preview.tsx)是 Wiki UI 的内置功能。编辑非 TXT 内容时默认显示，用户可以在编辑器内关闭。输入防抖后，用与保存相同的[编辑规划](../../plugins/wiki-domain/src/page-edit.ts)生成临时快照，再调用正文渲染器。草稿不写回 Store，取消不影响正文；已保存的正文、未保存的草稿和编译诊断均不因执行线程而异。

## 内容模块提供者

在[约定的 `content-modules` 入口](plugin-system.md#约定入口)用 `@lite-wiki/core/content-modules` 的 `definePluginContentModules` 默认导出一个函数。构建器检查默认导出的形状，不调用函数，并将模块地址写入 Manifest。主线程和 Worker 只发现已启用插件的提供者，不要求定义或执行 `activate`。禁用后，后续编译不再调用该插件的源码提供者或转译器；普通模块地址和别名仍可解析。提供者使用不依赖页面的 API，避免通过 Core 总入口或其他宿主模块引入浏览器专用行为。

- 函数接收 `(request, snapshot)`。`kind: 'module'` 请求包含说明符、导入方和 `with` 属性；返回稳定、全局唯一的 `$:/` ID、源码、内容类型，以及可选的编译路径和标题。ID 用作编译产物的 Runtime 地址，同一快照内，同一 ID 应代表同一份内容。不能处理时返回 `null`。
- 入口请求没有导入方，由调用方指定的提供者处理。后续导入交给应用的提供者；两个提供者同时返回模块时视为冲突，不按注册顺序挑选。
- `with { resolver: 'name' }` 的含义由提供者解释，没有提供者处理该请求时直接报错。普通带 `type` 的导入仍由 Runtime 读取原资源；其他普通导入在无提供者处理时按 Runtime 规则寻址。
- 调用方可以为每个提供者传入可结构化克隆的只读快照，包括尚未保存的草稿。如何建立索引和读取源码是提供者自己的实现，例如 [Wiki Domain](../../plugins/wiki-domain/src/content-modules.ts) 在函数内部处理文档标题和组件路径。

## 编译扩展

同一个提供函数也可以响应 `{ kind: 'compiler', contentType, path }` 请求：按内容类型和编译路径决定是否返回 [`compile(source, options)`](../../packages/core/src/content-modules.ts)，不处理时返回 `null`。未指定编译路径时，`path` 为模块 ID。内容编译器在需要转译时才查询；找不到转译器、或有多个提供者同时提供转译器，都在调用转译函数前报错。`options.purpose` 区分内容本体与组件的预览属性配置，后者也可用于独立阅读组件页，与是否启用草稿预览无关。

转译缓存用编译函数的引用区分实现。编译行为不变时应复用同一个函数以命中缓存；如果快照中的配置改变了编译行为，应返回不同的函数以避免复用旧产物。

JavaScript 内容直接作为模块，`text/plain` 内容把原文作为字符串默认导出，都不查询编译器。普通 JavaScript、CSS、JSON 或 TXT 资源的 [Runtime 导入](module-runtime.md#寻址与导入)也不需要内容编译扩展。

## Worker 与主线程

[编译入口](../../plugins/content-compiler/src/engine.ts)在首次请求按本轮组合选择后端。默认构建不包含 `@lite-wiki/worker-executor`，在主线程运行；[显式选入执行器](../cookbook/building-an-html.md#2-按需选择组合或源码目标)后，启用且浏览器支持 Web Worker 时，按需创建并复用 Worker。创建被环境阻止或后台执行环境失效时，本轮挂载改用主线程。任务的编译错误照常返回，不因源码错误或请求取消再换线程重编。

两个后端调用[同一个编译任务](../../plugins/content-compiler/src/task.ts)，使用同一快照、提供者、缓存策略和诊断格式。Wiki UI 总是在主线程用 [Runtime 子作用域](module-runtime.md#模块目录与作用域)加载输出并渲染。主线程执行时，较大的编译任务可能占用交互时间；切换线程不改变渲染语义。

[Worker 执行器](../../plugins/worker-executor/AGENTS.md)只认识任务入口和可克隆的输入、输出。任务入口导出 `createTask(loader)`，返回接收输入和取消信号的函数；每个 Worker 初始化一次任务实例。只将入口、调用方声明的额外模块根及可达依赖发送给 Worker。代码或相关别名变化时终止旧 Worker、取消在途请求，下次运行重建；释放宿主时终止 Worker。

验证入口：[编译器契约](../../plugins/content-compiler/src/compiler.test.ts)、[Worker 取消和热更新](../../plugins/worker-executor/src/executor.test.ts)、[真实产物](../../scripts/built-runtime.test.ts)、[离线切换线程与导出重开](../../scripts/worker-installation.test.ts)。
