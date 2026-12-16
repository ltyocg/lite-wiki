# AGENTS.md — Worker Executor

[模块任务执行器](src/executor.ts)负责收集调用方指定的模块及依赖、创建和复用 Worker、传递任务结果和取消、随模块变化或卸载终止 Worker。不引入内容编译器、Wiki、React 或预览 UI；不规定调用方在没有 Worker 时的行为。

任务入口及执行边界见[Worker 与主线程](../../docs/subsystems/content-compilation.md#worker-与主线程)。[协议](src/protocol.ts)与[后台入口](src/worker.ts)为本包私有实现。
