# 插件系统

这里记录插件的包身份、交付与接入契约。新增插件走[操作指南](../cookbook/adding-a-plugin.md)，内容语言和依赖解析属于[预览编译](preview.md)。

## 包与资源交付

- 插件是独立 workspace package，`package.json` 声明 `liteWiki.kind: "plugin"`，`exports["."]` 指向 `./src/index.ts` 或 `./src/index.tsx`。`name` 与 `version` 是身份和版本的唯一手写来源。
- ID 是全局唯一的 npm 包名形式，见 [`isPluginId`](../../packages/core/src/plugins/manifest.ts) 的字符及 214 字符限制；构建与运行时均拒绝非法或重复身份。插件按 ID 得到 `$:/plugins/<plugin-id>/` 资源前缀，不另设资源命名空间；不能按 npm scope 判定插件或 Core。
- 包用明确的 `exports` 公开入口，不使用 wildcard。构建器将运行模块的公开入口投影为 Bundle 的 `moduleAliases`；公开导入名不必等于源文件名。
- [`PluginManifest`](../../packages/core/src/plugins/manifest.ts) 由 [Build Host](../../packages/plugin-cli/src/plugin-package.ts) 根据包声明与约定入口生成，随插件 Bundle 交付。Bundle、Manifest 和入口资源的身份必须一致，Bundle 中恰有一个与 `manifest.entry` 对应的 `index.js`、`index.ts` 或 `index.tsx`
  。Manifest 指向的独立
  HTML 与内容模块提供者必须在该 Bundle 内。
- `pluginDependencies` 是直接插件 ID 数组。Build Host 只从 `package.json.dependencies` 中选取解析为 `liteWiki.kind: "plugin"` 的包；Core、Runtime、普通库及开发依赖不进激活图。写入 `dependencies` 的 LiteWiki 插件是激活硬依赖，不能只打包而不激活。

样式使用[模块导入](module-runtime.md#寻址与导入)，不通过清单注册。

### 构建与依赖边界

- Boot 是 HTML 中独立的自启动脚本；Core 和每个插件的模块分别归 `$:/core` 和 `$:/plugins/<plugin-id>`。跨插件导入使用对方的公开别名，且必须声明硬依赖；不会把另一个插件的实现内联或移入共享块。Boot 所需的最小 Runtime 与加载模块前必须执行的 Core 编译器分别自包含。
- 浏览器和 Worker 的外部包导入进入同一个依赖计划。只有 `$:/dependencies` 下的模块参与共享分块，内部块按内容寻址，不归任何插件所有。两个候选包解析有冲突时不共用同一个别名；本应用对每个依赖包只接受一个版本。
- 共享依赖的公开入口由包说明符、精确版本和包内入口生成稳定的资源 ID，与构建目录无关。已交付入口保留完整的运行时导出，不按本轮插件用到的名字裁剪。`manifest.dependencyRequirements` 记录构建时选定的版本、别名和对应资源 ID，由构建器生成，不写入 `package.json`。

### 约定入口

以下入口均可选，不写入 `package.json`。构建器对每种入口独立查找，按下表顺序使用第一个存在的文件；都不存在时跳过该扩展。

| 入口              | 由高到低的优先级                                                                                  | 职责                                                                                                                                                                      |
|-------------------|---------------------------------------------------------------------------------------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `build`           | `./src/build.ts` → `./src/build/index.ts` → `./src/build/index.tsx`                               | 使用 `@lite-wiki/plugin-cli` 的 [`definePluginBuild`](../../packages/plugin-cli/src/build/hooks.ts) 定义并默认导出构建钩子；只在 Build Host 加载，不进入运行时 Manifest。 |
| `html`            | `./src/html.ts` → `./src/html/index.ts` → `./src/html/index.tsx`                                  | 使用 `definePluginHtml` 定义并默认导出[静态 HTML 渲染器](html-artifact.md#静态-html-扩展)，构建器将选定的模块写入 `manifest.html`。                                       |
| `content-modules` | `./src/content-modules.ts` → `./src/content-modules/index.ts` → `./src/content-modules/index.tsx` | 使用 `definePluginContentModules` 定义并默认导出[内容模块提供者](preview.md#内容模块提供者)，构建器写入 `manifest.contentModules`，供 Worker 加载。                       |

## 运行时安装与卸载

- `application.resourceStore.installPlugin(snapshot, { enabled })` 原子安装独立构建输出的 `resource-bundles.json`。输入只包含一个插件 Bundle 和随附的共享依赖；已有兼容依赖可以不重复提供。独立构建默认未启用，安装时可传 `enabled: true`；硬依赖必须已安装，启用时硬依赖也必须已启用。
- Core 在提交前检查硬依赖、共享包的精确版本和所需公开入口。相同版本和资源 ID 的入口复用已安装模块，不替换实现；随包提供的同版新入口可以补进依赖 Bundle。版本或别名冲突、缺少需要的资源时拒绝整次安装，不更新模块目录。
- `application.resourceStore.removePlugin(id)` 卸载目标插件及其资源覆盖，不清理共享依赖。任何已安装插件（包括未启用的）仍声明该硬依赖时，拒绝卸载。成功的变更走既有[应用热更新](module-runtime.md#热更新)，无需重新构建 HTML；共享依赖不会因其安装来源被卸载而消失。

## 启用与停止

- 插件 Bundle 的 `enabled` 是应用状态，不是包声明。应用构建启用选中的根插件及其传递插件依赖；独立打包的插件标为 `false`。可写 Bundle 的 `enabled` 变更通过[热更新](module-runtime.md#热更新)重建应用。
- Core 从 `enabled: true` 的 Manifest 规划拓扑顺序，缺失、禁用或成环的硬依赖在求值插件入口前报出依赖链，不在运行时自动启用。按顺序导入每个入口并等待其 `activate` 完成，再导入依赖方；全部插件激活后才挂载 Shell。
- 插件入口由 Core 调度，默认导出 `definePlugin` 描述。可选 [`activate(context)`](../../packages/core/src/plugins/manifest.ts) 执行副作用，只返回 Core 消费的 `shell`，并在返回前完成依赖方需要的初始化。Core 不注入或登记插件自己的服务、命令、事件与工厂；这些 API 由公开子路径直接导出。普通模块导入不会激活插件，
  `enabled` 也不限制模块寻址或[预览编译](preview.md#编译扩展)读取声明。静态 HTML、编译扩展及其他激活前可加载的模块不应导入运行时插件入口或在求值时读取活动服务。
- [`ApplicationHost`](../../packages/core/src/application/contracts.ts) 提供宿主能力，例如资源读写、模块 Loader、保存 HTML 与就绪通知。`onReady` 是应用挂载并同步后的一次性通知；应用已就绪时同步调用。需要在就绪前取消时传入 `{ signal }`；传入已中止的信号会抛出中止原因。
- 每轮激活有自己的 `context.signal`，用于取消任务、解除订阅和同步清理。如果宿主必须等待清理完成或记录失败，创建资源后立即用 `context.onDispose(cleanup)` 登记，而不是等到激活结束。Core
  在停止和启动回滚时按激活逆序逐个中止插件的信号，逆序等待该插件已登记的清理，并汇总清理错误后再报告。取消后的激活不会挂载迟到的扩展，也不能再登记清理；未能响应取消的异步步骤结束后，插件负责释放迟到的资源，且不得再发布活动状态。模块实例有独立的[清理时机](module-runtime.md#热更新)
  ，不要在可跨重挂载缓存的模块里持有某轮激活的活动服务实例。

## Shell 挂载与清理

启用组合必须恰有一个 `IApplicationShell`。每次挂载用 `ApplicationShellContext.signal` 绑定该轮的订阅、任务和渲染根；中止后不能把已停止的实例留在 `state`。同一 Shell 热更新时复用 `state` 和 `lifetimeSignal`；需要跨重挂载保留的资源用 `lifetimeSignal` 同步清理，在切换 Shell 或停止应用时中止。

验证入口：[Manifest 校验](../../packages/core/src/plugins/manifest.test.ts)、[插件宿主生命周期](../../packages/core/src/plugins/host.test.ts)、[包检查与独立打包](../../scripts/plugin-cli.test.ts)。

## React 宿主适配

React 组件可从 [`@lite-wiki/react/hooks`](../../plugins/react/src/hooks.ts) 导入宿主适配，不在 Worker 中使用。Wiki Shell 在根节点以 `<ApplicationHostContext value={application}>` 提供 `ApplicationHost`；子组件用 `useApplicationHost()` 读取最近的宿主，缺少 Provider 时抛错。`ApplicationShellContext`
的挂载信号、跨重挂载状态和清理仍由挂载入口管理。

以下订阅 hooks 显式接收资源 Store 或本地化实例，不依赖 Provider：

- `useResourceSnapshot` 用 [Store 修订号](resource-store.md#生效版本与写入) 跟踪生效资源和 Bundle 的变化。查询应只读；使用稳定的查询函数可在无变更的渲染中复用结果。
- `useResourceChanges` 在订阅期间逐次接收 Store 的原始提交事件，可用于副作用，不用于读取初始视图。
- `useTranslation` 返回当前语言与指定命名空间的翻译函数，随宿主语言变化更新。三个 hooks 在对应宿主实例替换或组件卸载时移除订阅。
