# AGENTS.md — Preview

[`preview.ts`](src/preview.ts) 是包的公开入口；不要添加仅用于注册服务的 `src/index.ts`。引擎只通过 Core 公开 `StoreReader` 读取生效资源，由消费方的信号管理生命周期。

- Worker 启动脚本与私有编译模块由本包 [`package.json`](package.json) 声明；通信和资源地址在 [`worker-protocol.ts`](src/worker-protocol.ts)。二者必须支持离线 `file:` 页面。
- 内容寻址和语言转译属于提供者插件；不要引入 Wiki UI、React 或 Wiki Domain。调用与取消契约见[预览编译](../../docs/subsystems/preview.md)。
