# AGENTS.md — Wiki Domain

这里定义文档、组件、样式和工作区的领域数据，以及内容模块的寻址与源码读取。不要把这些规则上移到 Core 或下放到某个主界面。

## 领域约定

- [`page-edit.ts`](src/page-edit.ts) 在内存中规划候选页面和快照，供草稿展示和实际保存共用。它不依赖界面、编译器或执行线程，也不写 Store。

- 用户文档存入可写的 [`$:/documents` Bundle](src/content-bundles.ts)（`bundleType: documents`）；条目可写，ID 是 [22 位 base62 随机串](src/entity-id.ts)（128 位熵、`0-9A-Za-z`）。
- 文档格式为 Markdown（`text/markdown`）、MDX（`text/mdx`）或 TXT（`text/plain`）。TXT 按原文显示，不解析标记，也不随链接或导入目标的重命名而改写。
- 文档的层级由 `fields.parentId` 决定，同级顺序以 `$:/documents.entries` 中的相对位置为准。读取文档用 Bundle 的条目，不用按 ID 排序的 `listResources()`。拖拽通过调整条目的位置保存。
- 组件和样式是 Store 顶层的松散资源，ID 由内容路径派生（`$:/components/<路径>`）。完整文件路径存于 `fields.title`；父路径段不能是文件（以 `.jsx`、`.tsx` 或 `.module.css` 结尾）。
- 显式目录也是 `$:/components/<路径>` 下的松散资源，`fields.resourceType` 为 `directory`；文件路径也会派生父目录。目录和文件的可选 `fields.order` 按树的深度优先顺序保存。

## 导入约定

- 组件和样式直接用 `$:/components/<路径>` 作为 import 说明符，不需要导入属性。文档用 `with { resolver: 'documents' }`，按标题路径导入。
- 用 `documents` resolver 导入 TXT 时，[内容编译器](../../docs/subsystems/content-compilation.md#编译扩展)将原文作为字符串默认导出，无需内容 handler。
- 约定入口 [`content-modules.ts`](src/content-modules.ts) 在提供函数内部按快照建立索引。入口按 ID 读取，`resolver: 'documents'` 按标题路径读取，其他 Wiki 导入按 `$:/components/` 或组件间相对路径读取；都直接返回模块源码和内容类型。
