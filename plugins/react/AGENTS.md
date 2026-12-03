# AGENTS.md — React

本包按执行位置拆分 React 能力：

- [`build.ts`](src/build.ts) 使用 `definePluginBuild` 声明 React Compiler 的构建贡献。
- [`content-modules.ts`](src/content-modules.ts) 将 `text/jsx`、`text/tsx` 的编译请求交给 [`jsx-handler.ts`](src/jsx-handler.ts)。
- [`module-supply.ts`](src/module-supply.ts) 在宿主侧为预览结果提供 React 模块实例；不要从 Worker handler 导入该宿主模块。
- [`hooks.ts`](src/hooks.ts) 封装 [React 宿主适配](../../docs/subsystems/plugin-system.md#react-宿主适配)，不依赖 Wiki 领域或 Shell。
