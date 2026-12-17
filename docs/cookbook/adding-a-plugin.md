# 新增 workspace 插件

目标：从脚手架创建一个能独立构建、也能显式加入 lite-wiki 应用的插件。先按[根约定](../../AGENTS.md#命令与验证)安装依赖。以下命令从仓库根目录执行，示例插件名为 `@example/example-plugin`。

## 1. 建立包

```sh
pnpm plugin create '@example/example-plugin'
```

脚手架创建 `plugins/example-plugin/`，不生成空的激活入口；加 `--ui` 会生成主界面入口 `src/ui.ts`。在本仓库开发时，将生成的 `devDependencies` 中 `@lite-wiki/plugin-cli` 设为 `workspace:*`，再运行 `pnpm install` 连接 workspace 依赖。

## 2. 接入实际能力

只有需要初始化运行时资源，才添加 `src/activate.ts`，默认导出 `definePluginActivation({ activate })`。需要在选择主界面之前等待前置条件时，用独立的 `src/prepare.ts` 默认导出 `definePluginPreparation({ prepare })`；返回值通过 `prepareResult` 交给同一插件的 `activate`。查看[约定入口](../subsystems/plugin-system.md#约定入口)选择适合的扩展点；把调用方需要导入的模块加入 `package.json.exports`，依赖的其他插件加入 `package.json.dependencies`。

如果没有某个插件也能正常工作，把它放在 `optionalDependencies` 而不是 `dependencies` 中。例如内容编译器声明 `"optionalDependencies": { "@lite-wiki/worker-executor": "workspace:*" }`。首次编译时检查执行器 Bundle 是否启用、浏览器是否支持 Worker，满足条件才动态导入。分别构建不包含和显式包含可选提供方的组合；完整流程见[构建指南](building-an-html.md#2-按需选择组合或源码目标)。

### 异步初始化与清理

把可取消的初始化绑定到 `signal`。下面的 `createService()` 表示无法中途取消的创建操作：如果它在插件停用后才返回，必须自行释放结果。未取消时立即登记清理，然后再 `await`；初始化结束后再检查一次信号，确定仍然有效才发布服务。`initialize(signal)` 必须响应中止，并允许宿主随即调用 `dispose()`；不要同时在 `abort` 监听器和 `onDispose` 中释放同一个资源。

```ts
import { definePluginActivation } from '@lite-wiki/core'

export default definePluginActivation({
  async activate({ signal, onDispose }) {
    const service = await createService()
    if (signal.aborted) {
      await service.dispose()
      return
    }
    // 失败或停用时，撤销对外发布并释放资源；unpublishService 在未发布时不做任何事。
    onDispose(async () => {
      unpublishService(service)
      await service.dispose()
    })
    await service.initialize(signal)
    signal.throwIfAborted()
    publishService(service)
  }
})
```

`prepare` 中的临时资源用 `try/finally` 自行清理，例如[加密插件的解锁框](../../plugins/encryption/src/prepare.ts)。`mount` 中的渲染根和事件订阅绑定本轮 `signal`，可参考 [Minimal UI](../../plugins/minimal-ui/src/ui.ts)。只有明确要跨同一主界面重挂载保留的资源才绑定 `sessionSignal`。

## 3. 检查并独立打包

```sh
pnpm plugin check plugins/example-plugin
pnpm plugin build plugins/example-plugin
```

也可在插件目录运行 `pnpm exec lw-plugin check` 或 `pnpm exec lw-plugin build`，不必指定目录或声明同名包脚本。

检查命令应通过，打包目录 `dist/plugins/example-plugin/` 应包含 `manifest.json` 和 `resource-bundles.json`。新增公开导入时，核对 Bundle 别名指向实际进入产物的模块。

## 4. 加入应用验证

1. 脚手架创建的 workspace 插件会被[应用构建发现](../subsystems/plugin-system.md#应用插件发现)，无需手动登记；只在它应默认启用时修改[默认根插件](../../scripts/lib/first-party-plugin-catalog.ts)。
2. 普通插件可用 `pnpm build --plugins "wiki-ui,example-plugin" --output lite-wiki-example.html` 验证。若插件提供主界面，可用它替换 `wiki-ui` 直接测试，或保留两个来验证[启动时选择主界面](../subsystems/plugin-system.md#主界面挂载与清理)。
3. 打开构建结果，检查该插件声明的行为；新增导出或生命周期路径，补对应的包内或跨包测试，按[验证矩阵](../testing.md#验证矩阵)检查。

## 5. 在已有的 Minimal HTML 中补装内容编译器

准备一个带本地安装入口的 Minimal HTML；如果已有，跳过第一条命令。后两条命令只打包插件，不会改写 HTML。

```sh
pnpm build --plugins minimal-ui --output minimal.html
pnpm plugin build plugins/content-compiler
pnpm plugin build scripts/fixtures/preview-consumer
```

1. 用浏览器打开 `dist/minimal.html`。在文件选择器中先选 `dist/plugins/content-compiler/resource-bundles.json`，等列表出现 `@lite-wiki/content-compiler`。只安装可信的插件包：选择文件即安装并启用其中的代码。
2. 再选 `dist/plugins/preview-consumer/resource-bundles.json`。这个[示例消费插件](../../scripts/fixtures/preview-consumer/src/activate.ts)同时提供一个大写转译器，不依赖 Wiki UI、React 或网络。输入 `hello`，点击 **Preview**，应显示 `HELLO`。
3. 点击 Minimal UI 的「下载 HTML」，离线打开下载的副本，换一段文本再预览。这两个插件都来自副本，示例在主线程执行，不需要重新安装。原 Minimal 文件不受影响。
