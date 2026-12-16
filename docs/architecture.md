# lite-wiki 架构总览

lite-wiki 把平台、应用启用的插件和发布内容交付为一个 HTML。Core 提供通用资源契约和应用宿主；文档、组件、样式等 Wiki 业务由领域插件和应用主界面（Application UI）实现。[自托管服务](subsystems/self-hosted.md)复用同一个应用，将 Wiki 内容保存在 SQLite；两种模式都能导出可离线运行的 HTML。

## 从构建到页面

1. [应用构建](../scripts/lib/build-lite-wiki.ts) 在 Build Host 复用[插件构建工具](../tools/plugin-cli/AGENTS.md)，将插件、依赖与发布内容组装进 [HTML 产物](subsystems/html-artifact.md)。应用组合选定根插件，包声明决定插件身份、公开入口与硬依赖。
2. [Boot](../packages/boot/src/index.ts) 从 HTML 读取原始快照，服务端模式还会读取在线内容。Boot 展开资源来建立 [Runtime 目录](subsystems/module-runtime.md)，经共享桥接把合并后的快照和 Loader 交给 Core。
3. [Core](../packages/core/src/main.ts) 解析原始快照为 [ResourceStore](subsystems/resource-store.md)，确定要启用的主界面，建立 HTML 持久化并激活插件，再加载并挂载主界面。[插件系统](subsystems/plugin-system.md)定义平台接入和生命周期。
4. [Wiki UI](../plugins/wiki-ui/AGENTS.md) 提供默认主界面，负责导航、编辑和渲染；[Wiki Domain](../plugins/wiki-domain/AGENTS.md) 定义内容的寻址与源码读取。需要渲染时，主界面提供入口和快照，Core 调度 [内容模块编译](subsystems/preview.md)，主界面在主线程加载结果。

## 依赖方向

- Boot 与 Core 不直接依赖彼此，启动快照类型留在 Boot，Core 按自己的资源契约解析原始输入。Runtime 不依赖 Boot、Core、插件或构建脚本。
- Core 不依赖插件或 `scripts/`；Core 和 Runtime 不依赖 React 或其刷新插桩。
- 插件通过 Core 的公开 `exports` 访问平台；内容模块提供者使用 `@lite-wiki/core/content-modules`。跨插件也只使用对方公开 `exports`。Build Host 模块不进入 Browser 或 Worker。
- 内容模块提供者和编译 handler 不依赖 Wiki UI 或 `scripts/`。Wiki UI 通过 Core 公开 API 和 `ApplicationHost` 访问平台，不直接依赖 Core Platform、Persistence、编译实现或 `scripts/`。
- [Node 应用宿主](../apps/server/AGENTS.md)只通过 Core 和 Wiki Domain 的公开入口复用 Store 与内容校验。浏览器和 Worker 不导入 Node 应用，服务端模式通过同源 HTTP 连接它。

运行时导入约束由[架构测试](../scripts/architecture-boundaries.test.ts)检查；测试范围见[测试约定](testing.md#测试组织)。

## 改动放在哪里

| 要改的行为                     | 查阅入口                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| 单文件格式、同步与保存         | [HTML 产物](subsystems/html-artifact.md)、[资源 Store](subsystems/resource-store.md) |
| 在线保存、导入与部署           | [自托管服务](subsystems/self-hosted.md)                                              |
| 模块导入、替换与更新           | [模块运行时](subsystems/module-runtime.md)                                           |
| 插件组合、激活或主界面生命周期 | [插件系统](subsystems/plugin-system.md)                                              |
| 新内容语言或编译依赖规则       | [预览编译](subsystems/preview.md)                                                    |
| 文档关系、目录与内容地址       | [Wiki Domain](../plugins/wiki-domain/AGENTS.md)                                      |
| 内容加密与解锁                 | [内容加密](subsystems/encryption.md)                                                 |

其他参考见[子系统索引](subsystems/README.md)，操作步骤见[文档阅读入口](AGENTS.md#阅读入口)。
