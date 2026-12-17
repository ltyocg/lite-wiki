# AGENTS.md — 内容加密

[`src/prepare.ts`](src/prepare.ts) 在[启动准备](../../docs/subsystems/plugin-system.md#启动准备)时显示解锁框；[`src/activate.ts`](src/activate.ts) 把解锁出的内容写回 Store，[`src/build.ts`](src/build.ts) 在应用构建时封存内容。加密范围、门封格式和限制见[内容加密](../../docs/subsystems/encryption.md)。

- 加解密只用 Web Crypto，集中在 [`crypto.ts`](src/crypto.ts)，构建和浏览器共用同一实现；不引入加密依赖，也不要在别处另写一套。
- [`seal.ts`](src/seal.ts) 是构建与运行时导出共用的封存入口，内容范围依赖 Wiki Domain 的公开入口；改动范围时同步更新加密文档。
- `prepare` 只负责取得口令和解锁；写回内容和登记导出改写都在 `activate` 中完成。
- 解锁框由 [`lock-screen.ts`](src/lock-screen.ts) 创建，随准备信号移除。口令只通过 `prepareResult` 交给 `activate`，不写入 Store、页面节点或模块级变量。
