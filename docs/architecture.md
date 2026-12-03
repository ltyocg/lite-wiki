# lite-wiki 架构总览

lite-wiki 把平台、应用启用的插件和发布内容交付为一个 HTML。Core 提供通用资源契约和应用宿主；文档、组件、样式等 Wiki 业务由领域插件和 Shell 实现。

## 从构建到页面

1. [Build Host](../scripts/lib/build-lite-wiki.ts) 将插件、依赖与发布内容组装进 [HTML 产物](subsystems/html-artifact.md)。应用组合选定根插件，包声明决定插件身份、公开入口与硬依赖。
2. [Boot](../packages/boot/src/index.ts) 从 HTML 读取原始快照，展开资源来建立 [Runtime 目录](subsystems/module-runtime.md)，经共享桥接把快照和 Loader 交给 Core。
3. [Core](../packages/core/src/application/main.ts) 解析原始快照为 [ResourceStore](subsystems/resource-store.md)，建立 HTML 持久化并激活插件，然后挂载组合提供的 Shell。[插件系统](subsystems/plugin-system.md)定义平台接入和生命周期。
4. [Wiki Shell](../plugins/wiki-shell/AGENTS.md) 默认负责界面、编辑和渲染；[Wiki Domain](../plugins/wiki-domain/AGENTS.md) 定义内容的寻址与源码读取。需要渲染时，Shell 提供入口和快照，Core 调度 [内容模块编译](subsystems/preview.md)，Shell 在主线程加载结果。

## 依赖方向

- Boot 与 Core 不直接依赖彼此，启动快照类型留在 Boot，Core 按自己的资源契约解析原始输入。Runtime 不依赖 Boot、Core、插件或构建脚本。
- Core 不依赖插件或 `scripts/`；Core 和 Runtime 不依赖 React 或其刷新插桩。
- 插件通过 Core 的公开 `exports` 访问平台；内容模块提供者使用 `@lite-wiki/core/content-modules`。跨插件也只使用对方公开 `exports`。Build Host 模块不进入 Browser 或 Worker。
- 内容模块提供者和编译 handler 不依赖 Wiki Shell 或 `scripts/`。Wiki Shell 通过 Core 公开 API 和 `ApplicationHost` 访问平台，不直接依赖 Core Platform、Persistence、编译实现或 `scripts/`。

运行时导入约束由[架构测试](../scripts/architecture-boundaries.test.ts)检查；测试范围见[测试约定](testing.md#测试组织)。

## 改动放在哪里

| 要改的行为                      | 查阅入口                                                                             |
|---------------------------------|--------------------------------------------------------------------------------------|
| 单文件格式、同步与保存          | [HTML 产物](subsystems/html-artifact.md)、[资源 Store](subsystems/resource-store.md) |
| 模块导入、替换与更新            | [模块运行时](subsystems/module-runtime.md)                                           |
| 插件组合、激活或 Shell 生命周期 | [插件系统](subsystems/plugin-system.md)                                              |
| 新内容语言或编译依赖规则        | [预览编译](subsystems/preview.md)                                                    |
| 文档关系、目录与内容地址        | [Wiki Domain](../plugins/wiki-domain/AGENTS.md)                                      |

其他参考见[子系统索引](subsystems/README.md)，操作步骤见[文档阅读入口](AGENTS.md#阅读入口)。
