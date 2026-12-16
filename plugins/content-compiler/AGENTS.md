# AGENTS.md — Content Compiler

[公开入口](src/content-compiler.ts)为调用方统一选择执行方式。正文和草稿使用[同一个任务](src/task.ts)；任务只读取快照与内容模块提供者，不操作 DOM，不依赖 Worker、Wiki Domain 或 UI。

主线程是完整执行路径；可选的 [Worker 执行器](../worker-executor/AGENTS.md)只改变任务在哪里执行。错误和生命周期见[内容编译](../../docs/subsystems/content-compilation.md#worker-与主线程)。
