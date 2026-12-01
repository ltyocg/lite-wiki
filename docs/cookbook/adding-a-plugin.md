# 新增 workspace 插件

目标：从脚手架创建一个能独立构建、也能显式加入 lite-wiki 应用的插件。先按[根约定](../../AGENTS.md#命令与验证)安装依赖。以下命令从仓库根目录执行，示例插件名为 `@example/example-plugin`。

## 1. 建立包

```sh
pnpm plugin create '@example/example-plugin'
```

脚手架创建 `plugins/example-plugin/`；生成 Shell 时加 `--shell`。在本仓库开发时，将生成的 `devDependencies` 中 `@lite-wiki/plugin-cli` 设为 `workspace:*`，再运行 `pnpm install` 连接 workspace 依赖。

## 2. 接入实际能力

在入口定义插件，把调用方需要的模块加入 `package.json` 的 `exports`。按[插件系统](../subsystems/plugin-system.md)选择激活或静态 HTML 扩展；只有提供内容编译或依赖解析时才声明[编译扩展](../subsystems/preview.md#编译扩展)。

## 3. 检查并独立打包

```sh
pnpm --dir plugins/example-plugin check
pnpm --dir plugins/example-plugin build
```

检查命令应通过，打包目录 `dist/plugins/example-plugin/` 应包含 `manifest.json` 和 `resource-bundles.json`。新增公开导入时，核对 Bundle 别名指向实际进入产物的模块。

## 4. 加入应用验证

1. 在[内置插件目录](../../scripts/lib/first-party-plugin-catalog.ts)登记插件供选择；只在它应默认启用时加入默认组合。新增 Shell 时，同时在[组合定义](../../scripts/lib/plugin-selection.ts)登记所需的活动 provider。
2. 普通插件可用 `pnpm build --plugins "wiki-shell,example-plugin" --output lite-wiki-example.html` 验证。若新增的是 Shell，用它替换 `wiki-shell`，不要同时选择两个 Shell。
3. 打开构建结果，检查该插件声明的行为；新增导出或生命周期路径，补对应的包内或跨包测试，按[验证矩阵](../testing.md#验证矩阵)检查。
