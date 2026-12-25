# HTML 产物与持久化

单文件 HTML 同时交付启动代码和可恢复的 [Store 快照](resource-store.md#物理快照与资源地址)。应用如何组装、启动与挂载见[架构总览](../architecture.md)；实际构建命令见[构建单文件 HTML](../cookbook/building-an-html.md)。可在线保存的宿主和不随导出持久化的连接标记见[自托管服务](self-hosted.md)。

## DOM 标记

| `data-lite-wiki` 值 | 持久化节点                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `store`             | `script[type="application/json"]`，保存物理 `StoreItem[]`，是下次打开时的资源输入。        |
| `bootstrap`         | 内联 `script[type="module"]`，执行 Boot。                                                  |
| `plugin-html`       | 根据当前 Store 派生的静态 `body` 子元素；`data-lite-wiki-plugin` 记录拥有该节点的插件 ID。 |

Core 运行时从 `$:/core/logo.svg` 生成 favicon（`data-lite-wiki="favicon"`）。构建与导出的 HTML 只在 Store 快照里保存 SVG，打开文件并运行脚本后即可离线恢复 favicon。Wiki UI 通过 `@lite-wiki/core/logo.svg` 使用同一 SVG。

插件 HTML 不作为资源读回。运行时主界面、临时界面和活动样式由其各自生命周期管理，不写入 Store 节点。[加载插件](../../plugins/loading/AGENTS.md)的遮罩仅在运行时创建，不进入构建或导出的 HTML；无脚本时没有遮罩节点需要隐藏。Boot 的 `[data-lite-wiki-bootstrap-error]` 和 Core 的 `<lw-runtime-error>` 会让遮罩隐藏；这些错误节点不持久化。

## 静态 HTML 扩展

插件通过[约定的 `html` 入口](plugin-system.md#约定入口)提供独立模块，使用 `@lite-wiki/core` 的 [`definePluginHtml`](../../packages/core/src/platform/html-definition.ts) 默认导出同步渲染函数：接收 `readonly StoreItem[]`，返回 `readonly HTMLElement[]`。渲染器用全局 `document` 每次创建新节点，以 DOM API 设置文本和属性，不拼接
HTML，也不依赖插件激活或主界面状态。构建时由 [Build Host](../../scripts/lib/html.ts) 临时提供 JSDOM 文档，渲染结束后恢复原来的全局 `document`。

Core 在同步时移除旧的插件输出，按插件 ID 排序渲染，将返回的节点收养进目标文档并加归属标记。非数组、非元素以及 `html`、`head`、`body` 返回项均被拒绝。

## 同步与导出

- [`startHtmlResourceStorePersistence`](../../packages/core/src/platform/html.ts) 立即同步并订阅 Store，合并同一同步批次内的写入；`pagehide` 和页面变为隐藏时也会将当前快照同步到 DOM。当前挂载的信号中止后不再自动同步；`flush()` 仍可显式同步最后一份快照。同步更新的是页面中的原始 JSON，不会写回磁盘文件。
- `ApplicationHost.saveHtml()` 导出时克隆文档，移除未标记的 `body` 直接子节点，不递归清理。它更新标题、写入当前物理快照、重建静态插件节点，再将 HTML 下载为文件。它不拿生效资源列表代替物理快照。返回的 Promise 在下载开始后完成，导出失败时拒绝。
- 初次构建与导出共用序列化。Store 的 `script` 是原始文本节点，即使类型是 JSON，直接取 `outerHTML` 也不会转义其中的 `<`。序列化仅在副本上把 Store JSON 的 `<` 写为 `\u003C`，防止正文改变 HTML 解析；下次 `JSON.parse` 还原原值。只整理页面骨架，不递归格式化脚本或插件子树。

[HTML 回归测试](../../scripts/html-output.test.ts) 同时覆盖构建与浏览器导出的重新解析、特殊文本往返以及插件节点清理。
