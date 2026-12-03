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
pnpm --dir plugins/example-plugin check
pnpm --dir plugins/example-plugin build
```

检查命令应通过，打包目录 `dist/plugins/example-plugin/` 应包含 `manifest.json` 和 `resource-bundles.json`。新增公开导入时，核对 Bundle 别名指向实际进入产物的模块。

## 4. 加入应用验证

1. 在[内置插件目录](../../scripts/lib/first-party-plugin-catalog.ts)登记插件供命令行选择；只在它应默认启用时加入默认根插件。无需单独登记主界面或插件依赖。
2. 普通插件可用 `pnpm build --plugins "wiki-ui,example-plugin" --output lite-wiki-example.html` 验证。若插件提供主界面，用它替换 `wiki-ui`，不要同时选择两个主界面。
3. 打开构建结果，检查该插件声明的行为；新增导出或生命周期路径，补对应的包内或跨包测试，按[验证矩阵](../testing.md#验证矩阵)检查。
