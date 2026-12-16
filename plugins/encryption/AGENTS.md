# AGENTS.md — 内容加密

[`src/gate.ts`](src/gate.ts) 是[启动门禁](../../docs/subsystems/plugin-system.md#启动门禁)，在选择主界面和激活插件之前显示解锁框；[`src/index.ts`](src/index.ts) 在激活时把解锁出的内容写回 Store，[`src/build.ts`](src/build.ts) 在应用构建时封存内容。加密范围、门封格式和限制见[内容加密](../../docs/subsystems/encryption.md)。

- 加解密只用 Web Crypto，集中在 [`crypto.ts`](src/crypto.ts)，构建和浏览器共用同一实现；不引入加密依赖，也不要在别处另写一套。
- [`seal.ts`](src/seal.ts) 是构建与运行时导出共用的封存入口，内容范围依赖 Wiki Domain 的公开入口；改动范围时同步更新加密文档。
- 门禁只负责取得口令和解锁，不写 Store：此时 Store 变更尚未连接到模块目录。写回内容和登记导出改写都在 `activate` 中完成。
- 解锁框由 [`lock-screen.ts`](src/lock-screen.ts) 创建，随门禁的信号移除。口令只通过 `gateResult` 交给 `activate`，不写入 Store、页面节点或模块级变量。
