# AGENTS.md — Plugin CLI

本包只在 Build Host 执行。[`cli.ts`](src/cli.ts) 提供检查、脚手架和独立构建；[`plugin-package.ts`](src/plugin-package.ts) 实现声明读取，须遵守[包与资源交付契约](../../docs/subsystems/plugin-system.md#包与资源交付)。

[`build/collect.ts`](src/build/collect.ts) 和 [`build/worker-artifacts.ts`](src/build/worker-artifacts.ts) 为应用和独立包共用模块分析与 Worker 构建。按插件声明交付资源，不按包名选择构建路径。

常用命令见[插件打包指南](../../docs/cookbook/adding-a-plugin.md#3-检查并独立打包)；独立构建和脚手架的回归测试在 [`scripts/plugin-cli.test.ts`](../../scripts/plugin-cli.test.ts)。
