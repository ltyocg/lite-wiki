# 新增 workspace 插件

目标：从脚手架创建一个能独立构建、也能显式加入 lite-wiki 应用的插件。先按[根约定](../../AGENTS.md#命令与验证)安装依赖。以下命令从仓库根目录执行，示例插件名为 `@example/example-plugin`。

## 1. 建立包

```sh
pnpm plugin create '@example/example-plugin'
```

脚手架创建 `plugins/example-plugin/`，不生成空的激活入口；加 `--ui` 会生成主界面入口 `src/ui.ts`。在本仓库开发时，将生成的 `devDependencies` 中 `@lite-wiki/plugin-cli` 设为 `workspace:*`，再运行 `pnpm install` 连接 workspace 依赖。

## 2. 接入实际能力

只有需要在应用启动时初始化资源，才添加 `src/index.ts` 作为激活入口。构建钩子、静态 HTML、主界面或内容模块各有独立的[约定入口](../subsystems/plugin-system.md#约定入口)；[内容转译器](../subsystems/content-compilation.md#编译扩展)也由 `content-modules` 入口提供。把调用方需要导入的模块加入 `package.json.exports`，依赖的其他插件加入 `package.json.dependencies`。

如果没有某个插件也能正常工作，把它放在 `optionalDependencies` 而不是 `dependencies` 中。例如内容编译器声明 `"optionalDependencies": { "@lite-wiki/worker-executor": "workspace:*" }`。首次编译时检查执行器 Bundle 是否启用、浏览器是否支持 Worker，满足条件才动态导入。分别构建不包含和显式包含可选提供方的组合；完整流程见[构建指南](building-an-html.md#2-按需选择组合或源码目标)。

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
2. 再选 `dist/plugins/preview-consumer/resource-bundles.json`。这个[示例消费插件](../../scripts/fixtures/preview-consumer/src/index.ts)同时提供一个大写转译器，不依赖 Wiki UI、React 或网络。输入 `hello`，点击 **Preview**，应显示 `HELLO`。
3. 点击 Minimal UI 的「下载 HTML」，离线打开下载的副本，换一段文本再预览。这两个插件都来自副本，示例在主线程执行，不需要重新安装。原 Minimal 文件不受影响。
