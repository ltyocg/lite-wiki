# AGENTS.md — Runtime

这里放 Boot 与 Core 共用的最小资源目录、模块 Loader 和启动桥接。单一宿主的逻辑留在对应包；插件和构建工具可作为协议下游使用 Runtime。不要在这里读取 HTML 快照、解释 Bundle 或推断插件身份。

修改目录、解析、导入属性、作用域或热更新前查阅[模块运行时契约](../../docs/subsystems/module-runtime.md)；回归入口为[本包测试](src/index.test.ts)。
