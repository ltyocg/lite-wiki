# AGENTS.md — React

本包按执行位置拆分 React 能力：

- [`build.ts`](src/build.ts) 使用 `definePluginBuild` 声明 React Compiler 的构建贡献。
- [`content-modules.ts`](src/content-modules.ts) 提供 `text/jsx`、`text/tsx` 的编译函数。
- [`module-supply.ts`](src/module-supply.ts) 在宿主侧为正文和草稿提供 React 模块实例；不要从内容转译器导入该宿主模块。
- [`hooks.ts`](src/hooks.ts) 封装 [React 宿主适配](../../docs/subsystems/plugin-system.md#react-宿主适配)，不依赖 Wiki 领域或主界面。
