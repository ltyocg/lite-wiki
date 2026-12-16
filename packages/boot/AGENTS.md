# AGENTS.md — Boot

[`src/index.ts`](src/index.ts) 选择快照源、调用引导并报告失败。[`bootstrap.ts`](src/bootstrap.ts) 只处理原始快照、Runtime 目录和 Core 入口；在线协议只在 [`snapshot-source.ts`](src/snapshot-source.ts) 解释，变更时核对[自托管服务](../../docs/subsystems/self-hosted.md#页面与-http)。

- 通用引导只做建立目录并启动所需的最低校验。完整的资源和 Bundle 校验留给 Core 的 [ResourceStore](../core/src/kernel/resources.ts)，不要在 Boot 再实现一套校验。
- 把展开的候选资源和别名来源交给 Runtime 的 `createRecordCatalogFrom`；不在 Boot 重新实现生效版本选择或别名合并。
