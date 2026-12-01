# AGENTS.md — Plugin CLI

本包只在 Build Host 执行。[`cli.ts`](src/cli.ts) 提供检查、脚手架和独立构建；[`plugin-package.ts`](src/plugin-package.ts) 实现声明读取，须遵守[包与资源交付契约](../../docs/subsystems/plugin-system.md#包与资源交付)。

常用命令见[插件打包指南](../../docs/cookbook/adding-a-plugin.md#3-检查并独立打包)；独立构建和脚手架的回归测试在 [`scripts/plugin-cli.test.ts`](../../scripts/plugin-cli.test.ts)。
