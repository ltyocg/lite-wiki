# 新增 workspace 插件

目标：从脚手架创建一个能独立构建、也能显式加入 lite-wiki 应用的插件。先按[根约定](../../AGENTS.md#命令与验证)安装依赖。以下命令从仓库根目录执行，示例插件名为 `@example/example-plugin`。

## 1. 建立包

```sh
pnpm plugin create '@example/example-plugin'
```

脚手架创建 `plugins/example-plugin/`，不生成空的激活入口；加 `--ui` 会生成主界面入口 `src/ui.ts`。在本仓库开发时，将生成的 `devDependencies` 中 `@lite-wiki/plugin-cli` 设为 `workspace:*`，再运行 `pnpm install` 连接 workspace 依赖。

## 2. 接入实际能力

只有需要在应用启动时初始化资源，才添加 `src/index.ts` 作为激活入口。构建钩子、静态 HTML、主界面或内容模块各有独立的[约定入口](../subsystems/plugin-system.md#约定入口)；[内容转译器](../subsystems/preview.md#编译扩展)也由 `content-modules` 入口提供。把调用方需要导入的模块加入 `package.json.exports`，依赖的其他插件加入 `package.json.dependencies`。

## 3. 检查并独立打包

```sh
pnpm plugin check plugins/example-plugin
pnpm plugin build plugins/example-plugin
```

也可在插件目录运行 `pnpm exec lite-wiki-plugin check` 或 `pnpm exec lite-wiki-plugin build`，不必指定目录或声明同名包脚本。

检查命令应通过，打包目录 `dist/plugins/example-plugin/` 应包含 `manifest.json` 和 `resource-bundles.json`。新增公开导入时，核对 Bundle 别名指向实际进入产物的模块。

## 4. 加入应用验证

1. 脚手架创建的 workspace 插件会被[应用构建发现](../subsystems/plugin-system.md#应用插件发现)，无需手动登记；只在它应默认启用时修改[默认根插件](../../scripts/lib/first-party-plugin-catalog.ts)。
2. 普通插件可用 `pnpm build --plugins "wiki-ui,example-plugin" --output lite-wiki-example.html` 验证。若插件提供主界面，可用它替换 `wiki-ui` 直接测试，或保留两个来验证[启动时选择主界面](../subsystems/plugin-system.md#主界面挂载与清理)。
3. 打开构建结果，检查该插件声明的行为；新增导出或生命周期路径，补对应的包内或跨包测试，按[验证矩阵](../testing.md#验证矩阵)检查。
