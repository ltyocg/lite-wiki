# AGENTS.md — React

本包按执行位置拆分 React 能力：

- [`build.ts`](src/build.ts) 提供 `PluginBuildHook` 的 React Compiler 构建贡献。
- [`jsx-handler.ts`](src/jsx-handler.ts) 提供 `text/jsx`、`text/tsx` 的 Worker handler，在 [`package.json`](package.json) 声明。
- [`module-supply.ts`](src/module-supply.ts) 在宿主侧为预览结果提供 React 模块实例；不要从 Worker handler 导入该宿主模块。
