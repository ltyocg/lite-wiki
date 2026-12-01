# AGENTS.md — 平台包

按[架构总览的依赖方向](../docs/architecture.md#依赖方向)判断实现归属。涉及资源读写或 HTML 导出时分别读[资源 Store](../docs/subsystems/resource-store.md)与 [HTML 产物](../docs/subsystems/html-artifact.md)；涉及模块重载时读[模块热更新](../docs/subsystems/module-runtime.md#热更新)。

| 子包                                  | 职责                                   |
|---------------------------------------|----------------------------------------|
| [`boot/`](boot/AGENTS.md)             | 从 HTML 启动共享 Runtime 和 Core       |
| [`runtime/`](runtime/AGENTS.md)       | 模块目录、Loader、热更新和启动桥接     |
| [`core/`](core/AGENTS.md)             | 资源 Store、公开应用宿主和预览编译底座 |
| [`plugin-cli/`](plugin-cli/AGENTS.md) | Build Host 上的插件检查、打包和脚手架  |
