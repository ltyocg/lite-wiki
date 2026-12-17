# lite-wiki 架构总览

lite-wiki 把平台、应用启用的插件和发布内容交付为一个 HTML。Core 内的 Kernel 管理资源和插件生命周期，Application 组装浏览器宿主；文档、组件、样式等 Wiki 业务由领域插件和应用主界面（Application UI）实现。[自托管服务](subsystems/self-hosted.md)复用同一个应用，将 Wiki 内容保存在 SQLite；两种模式都能导出可离线运行的 HTML。

## 从构建到页面

1. [应用构建](../scripts/lib/build-lite-wiki.ts) 在 Build Host 复用[插件构建工具](../tools/plugin-cli/AGENTS.md)，将插件、依赖与发布内容组装进 [HTML 产物](subsystems/html-artifact.md)。选定的根插件及其硬依赖决定交付组合；声明可选依赖不会把它带入 HTML。
2. [Boot](../packages/boot/src/index.ts) 选择快照源。通用引导读取 HTML 并等待快照源完成，再一次性建立 [Runtime 目录](subsystems/module-runtime.md)，经共享桥接将快照和 Loader 交给 Core。
3. [应用组合入口](../packages/core/src/main.ts) 使用 Kernel 解析快照、规划插件与激活；浏览器宿主执行门禁、选择主界面，接入持久化与热更新，在挂载完成并同步后发布 Ready。[插件系统](subsystems/plugin-system.md)定义平台接入和生命周期。
4. [Wiki UI](../plugins/wiki-ui/AGENTS.md) 通过[内容编译器](../plugins/content-compiler/AGENTS.md)渲染正文；[Wiki Domain](../plugins/wiki-domain/AGENTS.md) 定义内容的寻址与源码读取。正文和编辑器内置的实时预览共用一套编译任务。默认发行版通过[可选 Worker 执行器](subsystems/content-compilation.md#worker-与主线程)在后台运行；不带执行器则在主线程运行，界面不变。

## 依赖方向

- Boot 与 Core 不直接依赖彼此，启动快照类型留在 Boot，Core 按自己的资源契约解析原始输入。Runtime 不依赖 Boot、Core、插件或构建脚本。
- [Kernel](../packages/core/src/kernel/) 只依赖自身和 [Runtime 纯契约](../packages/runtime/src/bridge.ts) `@lite-wiki/runtime/contracts`，类型依赖也相同。导入 Core 公开入口或使用 Store 不发布全局桥接。Application 负责组合 Kernel 与 Platform；Platform 不回读应用状态。内容编译器只使用公开的只读 Store 和模块作用域，不依赖具体 UI。
- Core 不依赖插件或 `scripts/`；Core 和 Runtime 不依赖 React 或其刷新插桩。
- 插件通过 Core 的公开 `exports` 访问平台；内容模块提供者使用 `@lite-wiki/core/content-modules`。跨插件也只使用对方公开 `exports`。Build Host 模块不进入 Browser 或 Worker。
- 内容模块提供者和编译 handler 不依赖 Wiki UI 或 `scripts/`。Wiki UI 通过 Core 公开 API 和 `ApplicationHost` 访问平台，不直接依赖 Core Platform、Persistence、编译实现或 `scripts/`。
- [Node 应用宿主](../apps/server/AGENTS.md)只通过 Core 和 Wiki Domain 的公开入口复用 Store 与内容校验。浏览器和 Worker 不导入 Node 应用，服务端模式通过同源 HTTP 连接它。

运行和类型依赖约束由[架构测试](../scripts/architecture-boundaries.test.ts)检查；测试范围见[测试约定](testing.md#测试组织)。

## 改动放在哪里

| 要改的行为                     | 查阅入口                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| 单文件格式、同步与保存         | [HTML 产物](subsystems/html-artifact.md)、[资源 Store](subsystems/resource-store.md) |
| 在线保存、导入与部署           | [自托管服务](subsystems/self-hosted.md)                                              |
| 模块导入、替换与更新           | [模块运行时](subsystems/module-runtime.md)                                           |
| 插件组合、激活或主界面生命周期 | [插件系统](subsystems/plugin-system.md)                                              |
| 正文编译、编辑器实时预览       | [内容编译与实时预览](subsystems/content-compilation.md)                              |
| 文档关系、目录与内容地址       | [Wiki Domain](../plugins/wiki-domain/AGENTS.md)                                      |
| 内容加密与解锁                 | [内容加密](subsystems/encryption.md)                                                 |

其他参考见[子系统索引](subsystems/README.md)，操作步骤见[文档阅读入口](AGENTS.md#阅读入口)。
