# 插件系统

这里记录插件的包身份、交付与接入契约。新增插件走[操作指南](../cookbook/adding-a-plugin.md)，内容语言和依赖解析属于[内容编译](content-compilation.md)。

## 包与资源交付

- 插件是独立 workspace package，`package.json` 声明 `liteWiki.kind: "plugin"`。`name` 与 `version` 是身份和版本的唯一手写来源。
- ID 是全局唯一的 npm 包名形式，见 [`isPluginId`](../../packages/core/src/kernel/plugin-manifest.ts) 的字符及 214 字符限制；构建与运行时均拒绝非法或重复身份。插件按 ID 得到 `$:/plugins/<plugin-id>/` 资源前缀，不另设资源命名空间；不能按 npm scope 判定插件或 Core。
- 包按需用明确的 `exports` 公开模块，不使用 wildcard，也不要求根导出 `exports["."]`。构建器将公开入口投影为 Bundle 的 `moduleAliases`；公开导入名不必等于源文件名。
- [`PluginManifest`](../../packages/core/src/kernel/plugin-manifest.ts) 由 [Build Host](../../tools/plugin-cli/src/plugin-package.ts) 根据包声明与约定入口生成，随插件 Bundle 交付。Manifest 声明的入口都必须在该 Bundle 内；没有运行时资源的插件也会交付 Bundle，保留其身份及依赖声明。
- `pluginDependencies` 是直接插件 ID 数组。Build Host 从 `package.json.dependencies` 中选取声明 `liteWiki.kind: "plugin"` 的包，不依赖其公开入口；Core、Runtime、普通库及开发依赖不进激活图。写入 `dependencies` 的 LiteWiki 插件是启用时的硬依赖。
- LiteWiki 插件用 `package.json.optionalDependencies` 声明可选插件，投影为 `manifest.optionalPluginDependencies`。同一目标不能既是硬依赖又是可选依赖，也不能可选依赖自身。可选插件可以不装在 Build Host 上；若已装则验证其插件身份和实际使用的公开入口。普通共享库用 `dependencies`。和硬插件依赖一样，包管理器使用版本范围，HTML 中的插件关系按 ID 判断。

样式使用[模块导入](module-runtime.md#寻址与导入)，不通过清单注册。

### 构建与依赖边界

- Boot 是 HTML 中独立的自启动脚本；Core 和每个插件的模块分别归 `$:/core` 和 `$:/plugins/<plugin-id>`。跨插件值导入必须有依赖声明，使用对方的公开别名，不内联对方实现。硬依赖可静态导入，可选依赖只允许字面量动态 `import()`；静态值导入、再导出和 `require()` 都会在构建时报错，纯类型引用不计入运行图。未交付的可选插件只留下动态说明符，不生成模块、别名或占位实现。Boot 与 Runtime Compiler 各自独立；Core、编译目标插件、共享依赖和 CSS 包装模块交付为 [Loader 可直接执行的函数体](module-runtime.md#寻址与导入)。
- 应用构建以 Core 和各插件各自的 `package.json.dependencies` 为准，校验外部依赖是否声明且安装版本是否满足范围。应用和独立插件构建都按值导入、再导出和字面量动态导入收集运行图，类型引用不计入。打包源码中的动态 `import()` 必须提供字面量，不能在运行时计算模块说明符。
- 浏览器和 Worker 的外部包导入进入同一个依赖计划。只有 `$:/dependencies` 下的模块参与共享分块，内部块按内容寻址，不归任何插件所有。两个候选包解析有冲突时不共用同一个别名；本应用对每个依赖包只接受一个版本。MDX 使用的 `decode-named-character-reference` 统一解析到无 DOM 的 `worker` 导出；其他依赖仍按浏览器条件解析。
- 共享依赖的公开入口由包说明符、精确版本和包内入口生成稳定的资源 ID，与构建目录无关。已交付入口保留完整的运行时导出，不按本轮插件用到的名字裁剪。`manifest.dependencyRequirements` 记录构建时选定的版本、别名和对应资源 ID，由构建器生成，不写入 `package.json`。

### 私有 Worker

需要独立 Worker 的插件可在 `package.json` 声明 `liteWiki.worker`，例如 `{"entry":"./src/thread.ts","modules":["./src/task.ts"]}`。`entry` 是 classic Worker 启动脚本，只可导入本插件的相对代码或 Runtime；它在 Loader 初始化前执行，不从网络或宿主解析依赖。可选 `modules` 是供 Worker 的 Loader 加载的私有模块，可以使用已声明的共享依赖。两者均使用 `./src/` 下的 JS 或 TS 文件，不得与浏览器入口或公开导出重叠。

[应用构建与独立打包共用实现](../../tools/plugin-cli/src/build/worker-artifacts.ts)：启动脚本为 `application/javascript` 自包含 IIFE，私有模块和内容模块提供者为预编译函数体；即使浏览器模块使用源码目标，Worker 也交付 `.js`。`manifest.worker` 记录包内产物地址，缺失的 Worker 资源不能安装。启动时机、通信协议和终止由插件负责，Core 不会因为安装插件就创建 Worker。

### 约定入口

约定入口均可省略，不在 `package.json` 中配置。生命周期统一写在 `./src/lifecycle.ts`。其他入口按 `./src/<name>.ts` → `./src/<name>/index.ts` → `./src/<name>/index.tsx` 查找，采用第一个存在的文件。Build Host 不执行生命周期或主界面模块。

| 入口        | 默认导出                                       | 调用方与时机                                                              |
| ----------- | ---------------------------------------------- | ------------------------------------------------------------------------- |
| `lifecycle` | `definePluginLifecycle({ prepare, activate })` | 应用：选择主界面前调用 `prepare`；确定启用组合后按依赖顺序调用 `activate` |
| `ui`        | `defineApplicationUI({ mount })`               | 应用：全部插件激活后挂载选定的主界面                                      |

生命周期模块的默认导出是对象字面量，可用 `definePluginLifecycle` 包装。至少显式声明 `prepare` 或 `activate` 中的一个；不使用属性展开或计算属性名。构建器静态识别声明的钩子，在 Manifest 中写入相应的 `prepare`、`activate` 字段，两个字段同时存在时指向同一资源。主界面入口仍写入 `manifest.ui`。普通模块可以通过 `exports` 公开，导入它不等于进入生命周期。

| 扩展点            | 默认导出                                                         | 调用方与时机                                                                                                                  |
| ----------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `build`           | [`definePluginBuild`](../../tools/plugin-cli/src/build/hooks.ts) | Build Host 执行构建钩子，不进入运行时 Manifest                                                                                |
| `html`            | `definePluginHtml`                                               | 构建、同步和导出时调用[静态 HTML 渲染器](html-artifact.md#静态-html-扩展)，入口写入 `manifest.html`                           |
| `content-modules` | `definePluginContentModules`                                     | 主线程或 Worker 的编译任务按需加载[内容模块提供者](content-compilation.md#内容模块提供者)，入口写入 `manifest.contentModules` |

### 应用插件发现

[应用构建](../../scripts/lib/first-party-plugin-catalog.ts) 从仓库 `plugins/` 的直接子目录发现声明 `liteWiki.kind: "plugin"` 的包。`--plugins` 和 `--source-plugins` 均接受目录名或包 ID；同一个名称指向不同的包时拒绝构建。发现不会启用插件：默认根插件由应用显式指定，`--plugins` 可替换默认组合。

## 运行时安装与卸载

从 `@lite-wiki/core` 调用 [`createPluginPackageManager(store)`](../../packages/core/src/application/plugins.ts) 创建应用包管理器。`install`、`uninstall` 和 `setEnabled` 在当前物理快照上同步规划，提交前检查候选依赖图及是否至少有一个可选主界面。禁止禁用或卸载最后一个可选主界面，也拒绝任何使所有候选界面都无法单独启用的组合。失败与无变化均不通知、不增加修订号；成功变更只提交一次。

这项检查只验证声明的组合，不求值模块，也不执行 `prepare`、`activate` 或 `mount`。提交后如果实际启动失败，应用清理已登记的资源并报告错误，不自动回滚快照。直接用 Store 编辑快照也不经过应用包管理器的主界面检查。

- `packages.install(snapshot, { enabled, expectedId })` 原子安装独立构建输出的 `resource-bundles.json`。输入只包含一个只读插件 Bundle 和随附的只读共享依赖；已有兼容依赖可以不重复提供。独立构建默认未启用，安装时可传 `enabled: true`；可选的 `expectedId` 用于拒绝选错的包。
- Core 在提交前检查插件硬依赖、共享包的精确版本和所需共享入口。缺少硬依赖时即使安装后不启用也会拒绝；缺少可选插件不影响安装或启用。相同版本和资源 ID 的共享入口复用已安装模块，不替换实现；随包提供的同版新入口可以补进依赖 Bundle。版本或别名冲突、缺少声明的资源时拒绝整次安装，不更新模块目录。
- `packages.uninstall(id)` 卸载目标插件及其资源覆盖，不清理共享依赖。任何已安装插件（包括未启用的）仍声明该硬依赖时，拒绝卸载。成功的变更走既有[应用热更新](module-runtime.md#热更新)，无需重新构建 HTML；共享依赖不会因其安装来源被卸载而消失。

## 应用与插件生命周期

一轮应用启动依次完成 `prepare` → 选择主界面 → `activate` → `mount` → 同步 → `ready`。应用结束本轮时，先卸载主界面，再停用插件。热更新重建会开始新的一轮，不等于卸载插件包。

| 对象   | 术语                     | 含义                                                                       |
| ------ | ------------------------ | -------------------------------------------------------------------------- |
| 插件包 | 安装 / 卸载，启用 / 禁用 | 安装决定资源是否存在；启用决定是否加入应用的运行组合                       |
| 插件   | 准备 / 激活 / 停用       | 准备满足启动前置条件；激活建立本轮能力；停用释放本轮资源，不改变 `enabled` |
| 主界面 | 挂载 / 卸载界面          | 创建或移除当前界面，不改变插件包是否安装                                   |
| 应用   | 启动 / 就绪 / 停止       | 应用可停止一轮并重建；就绪是应用状态，不是插件激活状态                     |

`prepare`、`activate` 和 `mount` 是宿主调用并等待的入口。`onReady` 是应用就绪通知，`onDispose` 是资源清理登记；两者都不是插件要实现的方法。`AbortSignal` 用来中止任务和解绑订阅，不是单独的生命周期阶段。

### 启动准备

- Core 初始化本地化后，按依赖顺序执行当前启用插件的 `prepare`。每个回调可以异步等待，例如[内容加密](encryption.md)等待口令；任一准备抛出或本次启动被取消，应用不继续启动。准备时尚未[选择主界面](#主界面挂载与清理)，因此执行过准备的界面插件不一定会被激活。
- [`ApplicationPreparationHost`](../../packages/core/src/application/contracts.ts) 提供文档、本地化、模块子作用域和只读 `StoreReader`，不提供 Store 写入、物理快照导出、`listEnabledPlugins`、`onReady` 或 `saveHtml`。此时尚未连接[热更新](module-runtime.md#热更新)，也没有已激活的插件服务；临时资源须自行清理，不依赖后续激活。
- 准备结果只交给本轮同一插件的 [`PluginActivationContext.prepareResult`](../../packages/core/src/application/contracts.ts)；没有准备钩子时为 `undefined`。页面内重建会重新执行准备，不使用模块级状态跨阶段传递。声明 `prepare` 的生命周期模块会在准备阶段求值，所以只在 `activate` 阶段可用的依赖应在该钩子中用字面量 `import()` 加载，不要顶层静态导入。不声明 `prepare` 的模块仍在激活时求值。静态 HTML 和编译扩展不要导入生命周期模块，也不要在求值时读取活动服务。

### 插件激活与停用

- 插件 Bundle 的 `enabled` 是应用状态。应用构建启用所选根插件及其传递硬依赖；独立打包的插件标为 `false`。`packages.setEnabled(pluginIds, enabled)` 原子修改启用标记（包括只读插件 Bundle），不改包内容；如果会破坏依赖图则拒绝。运行中修改标记会通过[热更新](module-runtime.md#热更新)重建应用。
- 启用集合按依赖排序：提供方先激活、后停用；可选关系仅在双方启用时约束顺序，不会自动安装或启用提供方。缺少硬依赖或实际启用图有环时，报出依赖链，不执行部分激活。没有激活入口的插件也参与排序。
- `activate(context)` 在返回前完成依赖方需要的初始化，不返回值。Core 不注册插件的服务、命令、事件或工厂；这些 API 由公开模块提供。禁用后不参与[内容编译扩展](content-compilation.md#内容模块提供者)的发现，但已安装的普通模块和别名仍然可寻址。
- `activate` 和 `mount` 通过 [`ApplicationHost`](../../packages/core/src/application/contracts.ts) 访问文档、资源读写、[模块子作用域](module-runtime.md#模块目录与作用域)、本地化、HTML 保存和就绪通知。`application.listEnabledPlugins()` 返回本轮最终启用组合的副本，而不是活动实例列表。使用可选能力时，先检查启用状态再按需动态导入；不要用能否解析别名判断是否启用，也不要用捕获导入异常判断是否安装。
- 创建资源后立即用 `onDispose(cleanup)` 登记需要等待的清理；用本轮 `signal` 取消任务、解绑订阅和做同步清理。应用停止本轮或回滚启动时，Core 按激活逆序逐个中止插件信号，再逆序等待其清理，汇总清理错误。取消后不能再登记清理或发布活动状态；不能响应取消的任务必须自行释放迟到的资源，见[异步初始化示例](../cookbook/adding-a-plugin.md#异步初始化与清理)。模块实例有独立的[清理时机](module-runtime.md#热更新)，不要把本轮活动服务留在可跨轮缓存的模块中。

## 主界面挂载与清理

应用构建和启动要求启用的插件（含硬依赖）中至少有一个声明 `manifest.ui`，独立插件打包不受此限制。只有一个时直接选定；有多个时，Core 在启动准备后、插件激活前显示选择界面。未选中的主界面插件被禁用但不卸载，其余插件的启用状态不变；会破坏依赖图的选项不可选，没有可选项时报告依赖错误。

选择写入当前页面的 Store 快照，不写回打开的文件，也不记录为浏览器偏好。选中界面启动后，页面会在浏览器顶层显示非模态的保存提示。点击「保存 HTML」可下载包含本次选择的文件，重新打开保存后的 HTML 时不再询问；点击 `×` 只收起提示，不保存或撤销选择。重新打开原文件仍须选择。选择框和保存提示的文案随 `<html lang>` 更新。

Core 只在本轮信号未中止时调用 `mount(context)`，并在 `mount` 完成后再次检查信号。异步挂载仍需响应中止，避免取消后继续挂载。挂载并同步后，应用才调用 `application.onReady(listener, { signal })` 登记的一次性监听器；已就绪时登记会立即同步调用。宿主不等待监听器的 Promise；同步抛错和异步拒绝都会记录为 `application-ready-listener-failed`，不影响其他监听器或应用启动。监听器以对应信号的中止原因为错误退出时不记录失败。传入已中止的信号登记仍会抛出中止原因；应用停止后不再调用监听器。

每次挂载用 `ApplicationUIContext.signal` 绑定该轮的订阅、任务和渲染根；中止后不能把已停止的实例留在 `state`。同一主界面热重挂载时复用 `state` 和 `sessionSignal`；需要跨重挂载保留的资源用 `sessionSignal` 同步清理，在切换主界面或停止应用时中止。

[`localization`](../../packages/core/src/localization.ts) 提供当前语言、翻译、命名空间和可取消订阅，不暴露本地化库实例。应用双向同步 `<html lang>`，并随当前挂载轮次清理宿主的本地化订阅。

验证入口：[Manifest 校验](../../packages/core/src/kernel/plugin-manifest.test.ts)、[Kernel 生命周期](../../packages/core/src/kernel/plugin-lifecycle.test.ts)、[浏览器插件接入](../../packages/core/src/application/plugin-host.test.ts)、[主界面挂载取消](../../packages/core/src/main.test.ts)、[产物中的选择与保存](../../scripts/built-runtime.test.ts)、[包检查与独立打包](../../scripts/plugin-cli.test.ts)。

## 快照改写

写入 HTML 的物理快照可以与 Store 中的内容不同，用于交付前把内容改写为不可直接读取的形式，例如[内容加密](encryption.md)。构建和运行时导出各有一个接入点；改写函数返回一份新的快照，不修改传入的条目。

- 构建时，应用组装在 Bundle 组装完成后、引用校验和 HTML 生成之前，按插件激活顺序调用各插件的 [`transformStoreItems`](../../tools/plugin-cli/src/build/hooks.ts)。`context.items` 是完整的应用快照，返回值整体替换它；`context.password` 来自环境变量 `LITE_WIKI_PASSWORD`，未设置时为 `undefined`，是否必需由钩子决定。[独立插件打包](../cookbook/adding-a-plugin.md#3-检查并独立打包)没有应用快照，不调用该钩子。
- 运行时，插件在 `activate` 中调用 [`registerSavedHtmlTransform`](../../packages/core/src/application/contracts.ts) 登记导出改写，停用时移除。保存 HTML 时，Core 按激活顺序把当前物理快照依次交给已激活插件的改写，再把结果写入文件；改写必须返回由 Store 条目组成的数组，否则保存失败。改写结果不写回 Store，页面的 Store 节点仍同步内存中的快照。

## React 宿主适配

React 组件可从 [`@lite-wiki/react/hooks`](../../plugins/react/src/hooks.ts) 导入宿主适配，不在 Worker 中使用。Wiki UI 在根节点以 `<ApplicationHostContext value={application}>` 提供 `ApplicationHost`；子组件用 `useApplicationHost()` 读取最近的宿主，缺少 Provider 时抛错。`ApplicationUIContext`
的挂载信号、跨重挂载状态和清理仍由挂载入口管理。

以下订阅 hooks 显式接收资源 Store 或本地化实例，不依赖 Provider：

- `useResourceSnapshot` 用 [Store 修订号](resource-store.md#生效版本与写入) 跟踪生效资源和 Bundle 的变化。查询应只读；使用稳定的查询函数可在无变更的渲染中复用结果。
- `useResourceChanges` 在订阅期间逐次接收 Store 的原始提交事件，可用于副作用，不用于读取初始视图。
- `useTranslation` 返回当前语言与指定命名空间的翻译函数，随宿主语言变化更新。三个 hooks 在对应宿主实例替换或组件卸载时移除订阅。
