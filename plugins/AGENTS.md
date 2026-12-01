# AGENTS.md — 插件

- 修改插件时，先查本包 `package.json` 中的 `exports` 和 `liteWiki`，按[插件系统](../docs/subsystems/plugin-system.md)变更身份、入口或生命周期；不要用目录名推断公开导入路径。
- 新增内容类型、导入 resolver 或依赖解析模块时，先读[编译扩展](../docs/subsystems/preview.md#编译扩展)；默认启用哪些插件则是 [`scripts/`](../scripts/AGENTS.md) 的应用组装职责。新增插件按[操作指南](../docs/cookbook/adding-a-plugin.md)验证。

| 子包                                              | 职责                                 |
|---------------------------------------------------|--------------------------------------|
| [`wiki-domain/`](wiki-domain/AGENTS.md)           | 文档、组件、样式和工作区领域规则     |
| [`wiki-shell/`](wiki-shell/AGENTS.md)             | 默认 React Shell 和内容预览          |
| [`mdx/`](mdx/AGENTS.md)                           | Markdown / MDX handler 和渲染组件    |
| [`react/`](react/AGENTS.md)                       | React 构建贡献、JSX / TSX 和宿主模块 |
| [`css-modules/`](css-modules/AGENTS.md)           | CSS Module 服务和 CSS handler        |
| [`minimal-shell/`](minimal-shell/AGENTS.md)       | 最小独立 Shell                       |
| [`tiddlywiki-shell/`](tiddlywiki-shell/AGENTS.md) | TiddlyWiki 风格的独立 Shell          |
| [`loading/`](loading/AGENTS.md)                   | 启动加载遮罩                         |
| [`noscript/`](noscript/AGENTS.md)                 | 禁用 JavaScript 时的降级内容         |
