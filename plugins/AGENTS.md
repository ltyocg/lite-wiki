# AGENTS.md — 插件

- 修改插件时，先查本包 `package.json` 中的 `exports` 和 `liteWiki`，按[插件系统](../docs/subsystems/plugin-system.md)变更身份、入口或生命周期；不要用目录名推断公开导入路径。
- 扩展内容寻址与源码读取时，先读[内容模块提供者](../docs/subsystems/content-compilation.md#内容模块提供者)；新增内容转译器时读[编译扩展](../docs/subsystems/content-compilation.md#编译扩展)。默认插件由 [`scripts/`](../scripts/AGENTS.md) 组装；新增插件按[操作指南](../docs/cookbook/adding-a-plugin.md)验证。

| 子包                                              | 职责                                 |
| ------------------------------------------------- | ------------------------------------ |
| [`wiki-domain/`](wiki-domain/AGENTS.md)           | 文档、组件、样式和工作区领域规则     |
| [`encryption/`](encryption/AGENTS.md)             | 用口令加密 Wiki 内容并在打开时解锁   |
| [`wiki-ui/`](wiki-ui/AGENTS.md)                   | 默认 React 主界面和内容预览          |
| [`content-compiler/`](content-compiler/AGENTS.md) | 内容编译、缓存与执行方式选择         |
| [`worker-executor/`](worker-executor/AGENTS.md)   | 在独立 Worker 中运行模块任务         |
| [`mdx/`](mdx/AGENTS.md)                           | Markdown / MDX handler 和渲染组件    |
| [`react/`](react/AGENTS.md)                       | React 构建贡献、JSX / TSX 和宿主模块 |
| [`css-modules/`](css-modules/AGENTS.md)           | CSS Module 服务和 CSS handler        |
| [`minimal-ui/`](minimal-ui/AGENTS.md)             | 最小独立主界面                       |
| [`tiddlywiki-ui/`](tiddlywiki-ui/AGENTS.md)       | TiddlyWiki 风格的独立主界面          |
| [`loading/`](loading/AGENTS.md)                   | 启动加载遮罩                         |
| [`noscript/`](noscript/AGENTS.md)                 | 禁用 JavaScript 时的降级内容         |
