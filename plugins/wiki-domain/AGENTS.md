# AGENTS.md — Wiki Domain

这里定义文档、组件、样式和工作区的领域数据，以及预览依赖的实体池寻址。不要把这些规则上移到 Core 或下放到某个 Shell。

## 领域约定

- 用户文档存入可写的 [`$:/documents` Bundle](src/content-bundles.ts)（`bundleType: documents`）；条目可写，ID 是 [22 位 base62 随机串](src/entity-id.ts)（128 位熵、`0-9A-Za-z`）。
- 文档的可选 `fields.order` 是同级顺序（非负安全整数）。未设置顺序的文档排在已排序的同级文档之后，按路径排序。
- 组件和样式是 Store 顶层的松散资源，ID 由内容路径派生（`$:/components/<路径>`）。完整文件路径存于 `fields.title`；父路径段不能是文件（以 `.jsx`、`.tsx` 或 `.module.css` 结尾）。
- 显式目录也是 `$:/components/<路径>` 下的松散资源，`fields.resourceType` 为 `directory`；文件路径也会派生父目录。目录和文件的可选 `fields.order` 按树的深度优先顺序保存。

## 导入约定

- 组件和样式直接用 `$:/components/<路径>` 作为 import 说明符，不需要导入属性，编译不转译该说明符。文档用 `with { resolver: 'documents' }`，按标题路径导入。
- [`package.json`](package.json) 声明 `liteWiki.importResolvers: ["documents"]` 和 `liteWiki.dependencyResolver`。解析模块 [`preview-dependency-resolver.ts`](src/preview-dependency-resolver.ts) 定义 `$:/components/`、相对导入及 `documents` 池的寻址；文档池按 resolver 名称与标题路径查找，在预览作用域执行。
