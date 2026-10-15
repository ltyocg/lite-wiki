# LiteWiki 项目文档

这组文档基于当前仓库源码整理。当前实现采用“Kernel + Platform + First-party Plugins”的微内核式架构，并使用 pnpm workspace monorepo 管理源码包。目录和入口以 `packages/` 和 `scripts/` 为准。

## 阅读顺序

1. [项目概况](./项目概况.md)：产品定位、当前能力和主要边界。
2. [设计初衷与总体思路](./设计初衷与总体思路.md)：单 HTML、内容种子、插件宿主和实时预览的设计动机。
3. [项目架构与模块说明](./项目架构与模块说明.md)：Kernel、Platform、Plugins 和 Build Host 的职责与依赖方向。
4. [内核设计说明](./内核设计说明.md)：PluginHost、Capability、Resource Store、Locale Registry 和 Application Manifest 的设计。
5. [实现细节与运行原理](./实现细节与运行原理.md)：Manifest、Browser Host、插件加载、Preview 和保存链路。
6. [开发、验证与扩展指南](./开发、验证与扩展指南.md)：命令、内容种子、插件、资源和验证要求。
7. [LiteWiki Plugin 脚手架](./插件脚手架.md)：插件创建、检查和独立构建命令。
8. [Wiki Domain 架构与逻辑说明](./wiki-domain-架构与逻辑说明.md)：文档、组件、样式领域模型、资源转换和插件协作流程。

## 当前目录速览

```text
packages/core/    内核协议、平台实现和应用入口
packages/core/            Core、Kernel、Platform 和应用入口
packages/plugin-cli/      Plugin 创建、检查和构建脚手架
  plugins/wiki-domain/      Wiki Domain 内容插件
  plugins/document-organization/ 文档组织插件
plugins/preview/          Preview 插件
plugins/workspace-ui/     Workspace UI 插件
plugins/*-shell/          Application Shell 插件
scripts/          Node Build Host、Manifest 生成、资源收集和测试
dist/             生产生成的单 HTML 和构建报告
```

## 文档范围

- 文档描述当前源码，不把 `dist/` 产物当作手工维护的源代码。
- 示例内容和运行时初始种子位于根目录 `content/`，由应用构建层注入最终产物。
- 官方语言资源随对应插件包放在 `plugins/*/src/locales/`。
- Application Manifest 在构建时由插件定义自动聚合生成。
