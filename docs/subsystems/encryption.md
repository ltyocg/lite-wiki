# 内容加密

[`@lite-wiki/encryption`](../../plugins/encryption/AGENTS.md)用口令加密随应用发布的 Wiki 内容，打开 HTML 时先解锁才能访问。它是可选插件，不在默认组合中；构建步骤见[构建加密的 HTML](../cookbook/building-an-html.md#3-构建加密的-html)。

## 加密范围

- 快照中的全部 Wiki 内容合并加密为一个门封：`$:/documents` Bundle、`$:/components/` 下的资源，以及 `fields.resourceType` 为 `asset` 的顶层资源。标题、路径、时间和图片字节都随条目加密，产物中不保留这些条目的 ID。
- 平台代码、插件及其静态 HTML 输出保持明文，页面才能在不解锁时显示解锁框。`<title>` 是构建标题，不属于 Wiki 内容。
- 加解密只用 Web Crypto，不引入依赖：PBKDF2-SHA-256（600,000 次迭代，16 字节随机盐）从口令派生 AES-256 密钥，AES-256-GCM（12 字节随机 IV）加密内容 JSON 的 UTF-8 字节。派生参数同时作为附加认证数据，与密文一并被改动时解密失败。格式定义见 [`crypto.ts`](../../plugins/encryption/src/crypto.ts)。

## 门封

门封是加密插件 Bundle 内的只读资源 `$:/plugins/@lite-wiki/encryption/vault`，`fields.resourceType` 为 `encrypted-vault`，`content.data` 是包含派生参数和 Base64 密文的 JSON。构建和运行时导出都调用 [`sealWikiContent`](../../plugins/encryption/src/seal.ts)：它移除快照中的明文内容并写入新门封，已有门封被替换。

## 解锁

解锁框由 [`lifecycle.ts`](../../plugins/encryption/src/lifecycle.ts) 的[启动准备](plugin-system.md#启动准备)显示，先于主界面选择和所有插件激活。没有门封的构建不加密，`prepare` 直接返回 `undefined`。

- 有门封时，先检查门封格式和当前页面能否使用 Web Crypto，再显示覆盖整个页面的解锁框；解锁框不能用 Esc 关闭。口令错误时显示提示并允许重试，提示保留到下一次提交。
- `prepare` 返回解锁结果，加密插件在 [`activate`](../../plugins/encryption/src/lifecycle.ts) 中才把内容写回 Store：文档 Bundle 以可写 Bundle 写入，组件、样式和图片成为顶层可写资源，图片原先的只读版本不再存在。同一 ID 已有可写条目时保留当前内容，所以应用在页面内重建后再次解锁不会覆盖本次打开后的修改。
- 口令通过 `prepareResult` 交给同一插件的 `activate`，只保留在当前应用轮次的内存中，不写入 Store 或页面。应用重建时会重新显示解锁框。
- 解锁后明文存在于页面内存的 Store 中，页面里的 Store 节点同步的也是这份明文；它不会写回磁盘文件。保存 HTML 时插件经[快照改写](plugin-system.md#快照改写)用同一口令重新封存当前内容，下载的文件与构建产物一样不含明文。
- Web Crypto 只在安全上下文提供。通过 `http://` 打开远程地址时无法解锁，插件在显示解锁框之前终止启动并说明原因。

## 限制

- 自托管服务没有口令，在线内容也不经本插件加解密。插件发现页面由[服务端](self-hosted.md)提供时拒绝解锁并终止启动；用加密的 HTML 初始化服务也读不到任何内容。加密只适用于独立打开或分发的 HTML。
- 持有文件的人可以离线尝试口令，防护强度取决于口令本身。口令只从环境变量读取，不提供命令行选项，避免留在 shell 历史和进程列表中。

验证入口：[加解密](../../plugins/encryption/src/crypto.test.ts)、[封存与还原](../../plugins/encryption/src/seal.test.ts)、[解锁流程](../../plugins/encryption/src/lifecycle.test.ts)、[加密构建的端到端](../../scripts/encryption.test.ts)。
