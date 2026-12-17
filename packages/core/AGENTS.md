# AGENTS.md — Core

Core 定义平台契约与浏览器宿主。公开入口以 [`package.json`](package.json) 的 `exports` 为准。

- [`kernel/`](src/kernel/) 管理物理快照、不变量与插件生命周期；只依赖自身和 Runtime。安装策略在 [`platform/`](src/platform/)，与普通资源写入共用 Store 提交点。
- [`main.ts`](src/main.ts) 编排应用轮次的准备、激活、挂载与停止；[`application/`](src/application/) 提供宿主契约、主界面选择、热重启和导出改写。Platform 不回读应用上下文；Wiki 领域行为留在插件。
- Core 直接渲染的浏览器界面使用原生 Web Components（自定义元素与 Shadow DOM），标签统一使用 `lw-` 前缀，由元素连接和断开管理订阅；不约束插件的界面实现。
- Core 只保留[内容模块提供者契约](src/content-modules.ts)；[内容编译器](../../plugins/content-compiler/AGENTS.md)处理转译和诊断；[Worker 执行器](../../plugins/worker-executor/AGENTS.md)只负责后台任务。
