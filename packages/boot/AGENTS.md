# packages/boot

Core 加载前执行的 HTML 启动入口，负责快照解析与校验、Bundle 展开、生效资源选择和模块别名收集，再启动共享 Runtime。

## 边界

- Boot 不依赖 Core；Boot 与 Core 只能通过 Runtime Bridge 解耦。
- 启动快照类型只属于 Boot，不下沉到 Runtime 或 Core；Core 使用自己的资源契约解析原始快照。
- 生效资源选择遵循 `shadow ?? original`，每个 ResourceId 最多一个 `original` 和一个 `shadow`。
