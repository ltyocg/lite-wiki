# packages/plugin-cli

插件检查、脚手架和独立构建工具，只运行在 Build Host，不进入浏览器运行时。

## 约定

- 插件可单独执行：`pnpm --dir plugins/<name> check` 和 `pnpm --dir plugins/<name> build`，由本包的 `lite-wiki-plugin` CLI 提供。
- 插件包必须使用明确的 `exports`，不发布 wildcard；跨插件导入只能使用公开子路径，Build Host 模块不得进入 Browser 或 Worker 目录。
- 插件 ID 使用 npm 包名格式（`name` 或 `@scope/name`，小写 ASCII 字母、数字、点号、下划线和连字符，最长 214 字符），非法或重复 ID 必须被拒绝。
- 跨包集成测试在 `scripts/plugin-cli.test.ts`。
