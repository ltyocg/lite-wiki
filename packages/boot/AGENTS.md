# AGENTS.md — Boot

[`src/index.ts`](src/index.ts) 是 Core 加载前的 HTML 启动入口，负责读原始快照、展开 Bundle、建立 Runtime 目录并运行 Core 入口。

- Boot 只检查能否启动：Store 能解析为 JSON 数组、入口模块存在且默认导出启动函数。完整的资源和 Bundle 校验留给 Core 的 [ResourceStore](../core/src/resources.ts)，不要在 Boot 再实现一套校验。
- 把展开的候选资源和别名来源交给 Runtime 的 `createRecordCatalogFrom`；不在 Boot 重新实现生效版本选择或别名合并。
