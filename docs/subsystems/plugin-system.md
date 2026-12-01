# 插件系统

这里记录插件的包身份、交付与接入契约。新增插件走[操作指南](../cookbook/adding-a-plugin.md)，内容语言和依赖解析属于[预览编译](preview.md)。

## 包与资源交付

- 插件是独立 workspace package，`package.json` 声明 `liteWiki.kind: "plugin"`，入口为 `src/index.ts`。`name` 与 `version` 是身份和版本的唯一手写来源。
- ID 是全局唯一的 npm 包名形式，见 [`isPluginId`](../../packages/core/src/plugins/manifest.ts) 的字符及 214 字符限制；构建与运行时均拒绝非法或重复身份。插件按 ID 得到 `$:/plugins/<plugin-id>/` 资源前缀，不另设资源命名空间；不能按 npm scope 判定插件或 Core。
- 包用明确的 `exports` 公开入口，不使用 wildcard。构建器将运行模块的公开入口投影为 Bundle 的 `moduleAliases`；公开导入名不必等于源文件名。
- [`PluginManifest`](../../packages/core/src/plugins/manifest.ts) 由 [Build Host](../../packages/plugin-cli/src/plugin-package.ts) 从包声明生成，随插件 Bundle 交付。Bundle、Manifest 和入口资源的身份必须一致，Bundle 中恰有一个与 `manifest.entry` 对应的 `index.js`、`index.ts` 或 `index.tsx`。Manifest 指向的独立
  HTML 与依赖解析模块必须在该 Bundle 内。

`liteWiki.build` 只在 Build Host 装载，不是运行时 Manifest 入口。`liteWiki.html` 声明[静态 HTML 扩展](html-artifact.md#静态-html-扩展)。样式使用[模块导入](module-runtime.md#寻址与导入)，不通过清单注册。

## 启用与停止

- `$:/core/application.json` 的 `plugins` 数组指定要启用的插件 ID。代码依赖可以随应用交付，但导入模块不会启用插件。Core 加载并校验所选插件，按 ID 调度激活，不从激活顺序推导业务服务的就绪关系。
- `src/index.ts` 默认导出 `definePlugin` 的纯描述。可选 `activate({ pluginId, signal, application })` 执行接入 Core 的副作用，可返回 `shell` 与 `dispose`。Core 消费平台扩展，不注入或登记插件自己的服务、命令、事件与工厂；这些 API 由公开模块直接导出和导入。
- [`ApplicationHost`](../../packages/core/src/application/contracts.ts) 提供宿主能力，例如资源读写、模块 Loader、保存 HTML 与就绪通知。`onReady` 是应用挂载并同步后的通知，不是业务事件总线。
- Core 停止插件时终止其信号并调用停止入口；不会挂载取消后迟到的扩展。插件或创建者负责释放自己创建的对象，包括激活失败前已经创建的对象。与模块一起存活的对象按[模块热更新](module-runtime.md#热更新)清理，不从插件停止推断模块已销毁。

## Shell 挂载与清理

启用组合必须恰有一个 `IApplicationShell`。每次挂载用 `ApplicationShellContext.signal` 绑定该轮订阅和任务；同一 Shell 热更新时复用 `state`，不能把已停止的实例留在其中。`lifecycle.reason` 区分更新和最终卸载；用 `lifecycle.onDispose(cleanup)` 为需要跨重挂载保留的对象登记最终清理，切换 Shell 或应用释放时执行。

验证入口：[Manifest 校验](../../packages/core/src/plugins/manifest.test.ts)、[插件宿主生命周期](../../packages/core/src/plugins/host.test.ts)、[包检查与独立打包](../../scripts/plugin-cli.test.ts)。
