# AGENTS.md — Core

Core 定义平台契约，提供资源 Store、应用宿主、HTML 持久化和预览编译。公开入口是 [`src/index.ts`](src/index.ts)。

- Core Kernel 不依赖 Core Platform、插件、React 或 Node。Wiki 专用数据留在领域插件，不增加 Core 特例。
- 修改预览底座、Worker 或扩展声明，按[预览编译](../../docs/subsystems/preview.md)区分平台调度与领域实现。
- [模块 Worker 协议](src/preview/module-worker.ts)归 Core，目录和 Loader 仍由 Runtime 提供。
