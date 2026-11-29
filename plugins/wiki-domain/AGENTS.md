# plugins/wiki-domain

文档、组件、样式等内容领域模型和工具，包含文档路径、父子关系、链接解析、工作区组织服务和预览依赖解析模块（实体池寻址约定）。

## 边界

- 不得依赖 Wiki Shell 或 `scripts/`。
- 提供依赖解析模块的插件：协议类型在插件内就地声明（结构化兼容），由编译 Worker 加载时的形状校验和集成测试兜底；解析约定的编译实现由 mdx 等 handler 插件提供。
- 与其他插件只通过公开 API 协作，不直接访问其他插件的内部实现。

## 领域约定

- 用户文档存入 `$:/documents` Bundle（bundleType: `documents`，Bundle 及其条目可写，条目 id 是 22 位 base62 随机串，128 位熵、`0-9A-Za-z`）。
- 文档的可选 `fields.order` 是同级顺序（非负安全整数）。未设置顺序的文档排在已排序的同级文档之后，按路径排序。
- 组件和样式是 Store 顶层的松散 Resource，id 由内容路径派生（`$:/components/<路径>`）；`$:/components/` 是 Wiki Domain 层面的前缀，Core 不解释。
- 组件/样式的完整文件路径存于 `fields.title`，父路径段不能是文件（`.jsx/.tsx/.module.css` 结尾）。
- 显式创建的目录是 `$:/components/<路径>` 下的松散 Resource，`fields.resourceType` 为 `directory`。已有文件路径也会派生父目录。目录和文件的可选 `fields.order` 按树的深度优先顺序保存。
- 导入语法：组件/样式直接用 `$:/components/<路径>` ResourceId 作为 import 说明符，不需要导入属性，编译时不做说明符转译；文档用 `with { resolver: 'documents' }` 导入属性按标题路径导入。
- 本插件在 package.json 声明 `liteWiki.importResolvers: ["documents"]` 和 `liteWiki.dependencyResolver`；resolver 声明 `$:/components/` 前缀、相对导入与 documents 池约定（documents 池经 importResolvers 的名称寻址，标题路径 + scope 包装）。
