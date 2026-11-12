# packages/boot

Core 加载前执行的 HTML 启动入口，负责快照读取与 Bundle 展开，再经 Runtime 的 `createRecordCatalogFrom` 完成生效资源选择、别名合并与目录构建，最后启动共享 Runtime。Boot 是引导而非校验器：除快照必须是数组、入口模块必须存在且默认导出启动函数外，不做结构与资源契约校验，快照合法性由 Core 的 ResourceStore
按自己的契约承担。

## 边界

- Boot 不依赖 Core；Boot 与 Core 只能通过 Runtime Bridge 解耦。
- 启动快照类型只属于 Boot，不下沉到 Runtime 或 Core；Core 使用自己的资源契约解析原始快照。
- 生效资源选择遵循 `shadow ?? original`，每个 ResourceId 最多一个 `original` 和一个 `shadow`。
- 模块别名的唯一性由构建方保证；别名合并随 Runtime 的目录构建进行，冲突会抛错，正常不触发。
