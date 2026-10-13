# LiteWiki 项目文档

这组文档基于当前仓库源码整理。当前实现采用“Kernel + Platform + First-party Plugins”的微内核式架构，目录和入口以 `src/kernel/`、`src/platform/`、`src/plugins/` 和 `scripts/` 为准。

## 阅读顺序

1. [项目概况](./项目概况.md)：产品定位、当前能力和主要边界。
2. [设计初衷与总体思路](./设计初衷与总体思路.md)：单 HTML、内容种子、插件宿主和实时预览的设计动机。
3. [项目架构与模块说明](./项目架构与模块说明.md)：Kernel、Platform、Plugins 和 Build Host 的职责与依赖方向。
4. [实现细节与运行原理](./实现细节与运行原理.md)：Manifest、Browser Host、插件加载、Preview 和保存链路。
5. [开发、验证与扩展指南](./开发、验证与扩展指南.md)：命令、内容种子、插件、资源和验证要求。
6. [微内核架构评估与演进方案](./微内核架构评估与演进方案.md)：架构决策、实施阶段和剩余演进方向。

## 当前目录速览

```text
src/kernel/       内核协议、插件宿主、资源和应用类型
src/platform/     Browser Host、Persistence、Localization、Resource Store 实现
src/plugins/      Wiki Domain、Preview、Workspace UI 和官方资源
scripts/          Node Build Host、Manifest 生成、资源收集和测试
dist/             生产生成的单 HTML 和构建报告
```

## 文档范围

- 文档描述当前源码，不把 `dist/` 产物当作手工维护的源代码。
- 示例内容和运行时初始种子位于 `src/plugins/wiki-domain/content/`。
- 官方语言资源位于 `src/plugins/lite-wiki/locales/`。
- Application Manifest 在构建时由插件定义自动聚合生成。
- `设计改进提案.md` 保留较早阶段的设计评审记录，其中部分路径属于历史路径，不作为当前实现入口。
