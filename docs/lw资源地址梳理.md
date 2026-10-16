# LiteWiki `lw://` 资源地址梳理

本文记录统一资源模型后的 `lw://` 地址协议。扫描基准：2026-10-14。

## 1. 核心原则

LiteWiki 内核不再把文档、组件、样式和变量视为四种不同的资源类型。它们全部使用同一种 `ResourceRecord`：

```ts
type ResourceRecord = {
  address: string | ResourceAddress
  content: ResourceContent
  attributes?: {
    type?: string
    title?: string
    [key: string]: unknown
  }
  createdAt?: string
  updatedAt?: string
}
```

内核只关心三个维度：

```text
address       资源身份和位置
content       文本或二进制内容
attributes    类型、标题、标签和插件自定义字段
```

`document`、`component`、`style`、`variable` 是插件和应用层对资源的业务解释，不再是 Kernel Resource Store 的硬编码联合类型。

## 2. 地址空间

当前正式地址空间包括用户工作区、系统资源、第三方依赖、持久化状态和临时资源：

```text
lw://home/<资源路径>       # 所有用户和工作区内容
lw://system/<系统路径>     # LiteWiki 内核、宿主和第一方插件资源
lw://vendor/<依赖路径>     # 第三方依赖构建产物
lw://state/<状态路径>      # 应用配置、索引和其他持久化状态
lw://temp/<临时路径>       # 可清理的临时资源和缓存
```

示例：

```text
lw://home/系统首页
lw://home/Button.tsx
lw://home/ComposedPanel.module.css
lw://home/theme.json
lw://system/main.js
lw://system/plugins/@lite-wiki/preview/index.js
lw://vendor/packages/react.js
```

`lw://home/` 下的资源统一由 Resource Store 管理。MIME 类型和插件写入的业务属性共同帮助上层解释内容；Kernel 只约定通用的 `title` 属性，不解释插件自定义的 `resourceType` 或 `tags`：

| 业务用途 | 地址示例                     | MIME 类型                     | 插件属性 `attributes.resourceType` |
| -------- | ---------------------------- | ----------------------------- | ---------------------------------- |
| 文档     | `lw://home/系统首页`         | `text/markdown` 或 `text/mdx` | `document`                         |
| 组件     | `lw://home/Button.tsx`       | `text/tsx`                    | `component`                        |
| 样式     | `lw://home/Panel.module.css` | `text/css`                    | `style`                            |
| 变量     | `lw://home/theme.json`       | `application/json`            | `variable`                         |

这些分类是插件业务元数据，不改变资源的存储、快照、事务和事件模型。`title` 是 Kernel 保留的通用资源元数据；`tags` 等其他字段由领域插件自行定义。

## 3. 资源地址规则

资源地址的解析、相对路径解析、路径规范化和编码均以浏览器原生 `URL` 类为准。`lw://home` 会按 URL 语义规范化为 `lw://home/`；`.` 和 `..` 路径段也由 `URL` 负责规范化，而不是由 Kernel 自己拒绝或实现一套路径算法。

`ResourceAddress` 当前只表达 `host` 和 `path`，因此 query 和 fragment 不属于资源身份。解析资源地址时，如果 URL 含有 query 或 fragment，会在资源模型边界被拒绝；文档链接中的 fragment 则由 Wiki Domain 在调用资源解析前单独处理。

插件资源相对路径同样先通过 `URL` 相对地址算法解析，只有解析结果越出 `lw://system/plugins/<plugin-id>/` 根目录时才会被拒绝。这是插件资源命名空间约束，不是对 URL `..` 语义的重新实现。

fragment 不属于资源地址本身。文档链接由 Wiki Domain 单独拆分 fragment：

```text
lw://home/系统首页/写作说明#某个章节
```

其中 canonical resource URI 是：

```text
lw://home/系统首页/写作说明
```

权威实现位于：

- `packages/core/src/kernel/resources/resource-address.ts`：地址生成、解析和规范化；
- `packages/core/src/kernel/resources/resource-types.ts`：统一资源记录、内容、属性和 Store 契约；
- `packages/core/src/kernel/resources/resource-resolver.ts`：资源引用和相对路径解析；
- `packages/core/src/platform/resources/resource-store.ts`：内存、草稿和组合 Store 实现；
- `packages/core/src/platform/persistence/local-store.ts`：HTML 应用资源的读取和恢复；Workspace seeds 由 `plugins/document-organization/src/local-store.ts` 解析。

## 4. 业务层如何解释统一资源

业务插件可以在自己的模型中继续使用业务分类。例如 Wiki Domain 仍然维护：

```ts
type LiteWikiEntity = LiteWikiDocument | LiteWikiUserComponentEntity | LiteWikiUserStyleEntity
```

这是编辑器和预览器的业务模型，不是 Kernel Resource Store 的资源类型。

对应关系如下：

```text
ResourceRecord
  ├── attributes.resourceType = document   → Wiki Domain 文档模型
  ├── attributes.resourceType = component  → Preview / Workspace 组件模型
  ├── attributes.resourceType = style      → CSS Module 处理
  └── attributes.resourceType = variable   → Runtime 变量能力
```

如果未来增加模板、查询、附件、数据集等内容，只需要由插件定义新的 `attributes.resourceType` 和解释逻辑，不需要修改 Kernel 的资源联合类型。

## 5. 系统和第三方资源

系统资源仍然使用稳定的 `lw://system/` 地址：

```text
lw://system/main.js
lw://system/manifest/application.json
lw://system/runtime/lite-wiki.js
lw://system/plugins/<plugin-id>/index.js
lw://system/plugins/<plugin-id>/locales/zh-CN.json
```

第三方依赖构建产物使用：

```text
lw://vendor/packages/<package>-<hash>.js
```

`system` 和 `vendor` 不是用户资源的业务类型，它们代表来源和信任边界；Resource Store 将它们放在同一个只读层：

```text
system     → LiteWiki 自己提供的只读资源
vendor     → 第三方依赖的只读资源
home       → 用户内容，进入 persistent 层
state      → 应用状态，进入 persistent 层
temp       → 可清理临时资源，进入 temp 层
drafts     → 编辑过程中的草稿覆盖层
persistent → home 和 state 的持久化资源层
readonly   → system 和 vendor 的只读资源层
```

地址 host 和 Resource Store layer 是两个独立维度。`lw://home/` 和 `lw://state/` 资源进入 persistent 层，`lw://temp/` 资源进入 temp 层，`lw://system/` 和 `lw://vendor/` 资源进入 readonly 层。变量资源仍然使用 `lw://home/*.json` 地址，通过 MIME 类型和资源属性识别，不再单独占用 runtime 层。

## 6. 构建、运行时和源码的边界

`lw://` 不是 TypeScript 路径别名，也不映射到固定源码目录：

```text
TypeScript / 编辑器  → 解析源码相对路径和普通 CSS Module
Build Host           → 根据插件 index.ts 所在目录生成资源条目
Runtime / Preview    → 解析和加载 lw:// 资源地址
```

第一方源码之间使用相对路径导入。用户资源中的绝对地址统一使用 `lw://home/`；系统插件和构建产物使用 `lw://system/` 或 `lw://vendor/`。

例如：

```tsx
import Button from 'lw://home/Button.tsx'
import classes from './Panel.module.css'
```

相对 CSS Module 会解析为：

```text
lw://home/Panel.module.css
```

## 7. 变量资源

变量不再拥有独立的 `lw://variable/` 地址空间，而是普通资源记录：

```text
lw://home/theme.json
```

运行时变量通过资源属性识别：

```json
{
  "resourceType": "variable",
  "type": "application/json"
}
```

变量资源仍由宿主层通过 `ResourceStore` 控制。地址统一不意味着权限统一；插件能否写入、删除或监听资源，仍然取决于宿主注入的 Capability 和 Store 层策略。

## 8. 持久化和 HTML 导出

HTML 应用资源包中的每个条目都是统一的 `ApplicationResourceEntry`：

```ts
type ApplicationResourceEntry = {
  path: string
  text: string
  type: string
  attributes?: ResourceAttributes
  createdAt?: string
  updatedAt?: string
}
```

静态资源和可变资源分开保存：

```text
application-resources
    system/vendor 静态资源、插件入口、locale 和 Manifest

application-state
    lw://home/ 和 lw://state/ 下的用户内容与应用状态
```

文档的树结构仍然保存在：

```text
lw://state/workspace/documents.json
```

文档正文、用户组件、CSS Module 和运行时变量都作为 `lw://home/` 条目参与 HTML 保存和恢复；应用运行时会在资源变化后将这些条目同步回当前页面的 `application-state` 节点。

## 9. 设计结论

LiteWiki 采用：

```text
统一 ResourceRecord
+ 统一 Resource Store
+ 统一 lw://home/ 地址空间
+ Kernel 保留 title，插件通过 attributes.resourceType、attributes.tags 等自定义属性扩展
+ 独立的 system/vendor namespace
+ 独立的 layer 和 capability 权限
```

这样既借鉴了 TiddlyWiki 的统一数据模式，又保留了 LiteWiki 对插件、构建产物、运行时层和权限边界的需要。
