# LiteWiki HTML 数据结构说明

本文按当前实现说明 LiteWiki 的单 HTML 数据结构、资源 Store、Resource Bundle、Boot/Runtime 启动链路，以及浏览器内编辑后的 HTML 持久化语义。

当前实现的核心数据类型是 `StoreItem[]`，不是独立的 `ResourceSnapshot`、`ResourceRecord` 或 `ResourceEntry` 类型。资源 ID 在 TypeScript 中直接使用 `string`；“资源 ID”只是业务概念，不是额外的类型别名。

相关实现：

- HTML 构建：[scripts/lib/html.ts](../scripts/lib/html.ts)
- 应用构建：[scripts/lib/build-lite-wiki.ts](../scripts/lib/build-lite-wiki.ts)
- HTML 运行时持久化：[packages/core/src/html.ts](../packages/core/src/html.ts)
- Resource Store 契约和实现：[packages/core/src/resources.ts](../packages/core/src/resources.ts)
- Core 应用启动：[packages/core/src/main.ts](../packages/core/src/main.ts)
- Boot 读取和校验：[packages/boot/src/index.ts](../packages/boot/src/index.ts)
- Runtime Bridge 和资源选择：[packages/runtime/src/bridge.ts](../packages/runtime/src/bridge.ts)
- Runtime Module Loader：[packages/runtime/src/index.ts](../packages/runtime/src/index.ts)
- Build Host 的 Bundle 构建：[packages/plugin-cli/src/build/resource-bundles.ts](../packages/plugin-cli/src/build/resource-bundles.ts)

## 1. 单 HTML 的整体结构

应用构建器的 `buildHtml()` 生成的 HTML 结构如下。下面的内容是结构示意，实际资源数据和 Boot 源码会被内联到对应节点中。

```html
<!DOCTYPE html>
<html lang="zh-CN" data-theme="light dark">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>LiteWiki MVP</title>
  </head>
  <body>
    <script data-lite-wiki="store" type="application/json">
      [StoreItem[] JSON]
    </script>
    <script data-lite-wiki="bootstrap" type="module">
      [Boot 内联模块]
    </script>
    <noscript data-lite-wiki="noscript">
      <ul>
        <li>[顶层 StoreItem.id]</li>
      </ul>
    </noscript>
  </body>
</html>
```

三个节点由同一个 `data-lite-wiki` 属性区分：

| 节点 | 标记值 | 内容和用途 |
| --- | --- | --- |
| Store 数据 | `store` | `StoreItem[]` 的 JSON，是应用资源数据的持久化入口。 |
| Boot | `bootstrap` | 浏览器加载后首先执行的内联 ES Module。 |
| 无脚本降级列表 | `noscript` | 由顶层 `StoreItem[]` 派生的 ID 列表，不保存完整资源内容。 |

`noscript` 列出的是顶层 Store Item 的 ID：普通资源的 ID 或 Bundle 根的 ID；Bundle 内的 `entries` 不会逐条展开到这个列表中。

HTML 中的 Store 节点是运行时读取资源的唯一持久化入口。运行时创建的插件 DOM、Shell DOM 和其他未标记的 `body` 直接子节点都不属于持久化数据。

## 2. StoreItem 数据模型

当前 HTML Store 的顶层值必须是数组，数组元素只能是普通 `Resource` 或 `ResourceBundle`：

```ts
interface ResourceBase {
  id: string
  /** 省略或 false 表示可写；true 表示只读。 */
  readonly?: boolean
}

interface Resource extends ResourceBase {
  content: {
    mimeType: string
    data: string
  }
  fields: Readonly<Record<string, unknown>>
  createdAt?: string
  updatedAt?: string
}

interface ResourceBundle extends ResourceBase {
  bundleType: string
  entries: readonly Resource[]
}

type StoreItem = Resource | ResourceBundle
```

Core 还定义了三种带固定 `bundleType` 的 Bundle：

```ts
interface CoreResourceBundle extends ResourceBundle {
  bundleType: 'core'
}

interface PluginResourceBundle extends ResourceBundle {
  bundleType: 'plugin'
  title: string
  description?: string
  version: string
  requires?: readonly string[]
}

interface DependencyResourceBundle extends ResourceBundle {
  bundleType: 'dependency'
  title: string
  version: string
  moduleAliases: Readonly<Record<string, string>>
}
```

### 2.1 Resource 字段

| 字段 | 含义 |
| --- | --- |
| `id` | 全局资源身份。资源 ID 直接使用字符串，路径部分按业务约定解释。 |
| `readonly` | 物理资源是否只读。省略时等同于可写。 |
| `content.mimeType` | 内容的 MIME 类型。Runtime 根据它决定按模块、JSON、文本或其他资源处理。 |
| `content.data` | 始终是字符串；文本资源保存原文，二进制资源保存 Base64。 |
| `fields` | 开放的业务元数据。资源分类、标题、父文档等信息放在这里，而不是扩展 Resource 顶层结构。 |
| `createdAt` | 可选的创建时间，通常是 ISO 8601 字符串。 |
| `updatedAt` | 可选的更新时间，通常是 ISO 8601 字符串。 |

### 2.2 ResourceBundle 字段

Bundle 是资源的物理组织方式，不是另一种资源内容格式。Bundle 根保存容器身份和 Bundle 元数据，`entries` 只允许放 `Resource`，不能嵌套另一个 Bundle。

常见 Bundle ID 为：

| Bundle 类型 | Bundle ID | 主要元数据 |
| --- | --- | --- |
| Core | `$:/core` | `bundleType: "core"` |
| 插件 | `$:/plugins/<plugin-id>` | `title`、`version`、`requires` |
| 第三方依赖 | `$:/dependencies/<package-name>` | `title`、`version`、`moduleAliases` |

普通用户资源通常直接作为顶层 `Resource` 保存，不需要人为创建 Bundle。应用也允许通过 `ResourceStore.writeBundle()` 创建可写的通用 Bundle。

## 3. 资源 ID 和结构约束

资源 ID 和 Bundle ID 共用全局命名空间。当前实现的主要约束如下：

- ID 必须是非空字符串，不能包含换行或 `NUL` 字符。
- Bundle ID 不能重复。
- Bundle 不能嵌套 Bundle。
- 一个资源 ID 最多有一个 `readonly: true` 版本和一个可写版本（`readonly` 省略或为 `false`）。
- 资源 ID 不能同时作为 Bundle ID 使用。
- `$:/core/`、`$:/plugins/<plugin-id>/` 和 `$:/dependencies/` 是框架资源的保留前缀。
- Bundle 根使用 `$:/core`、`$:/plugins/<plugin-id>` 或 `$:/dependencies/<package-name>` 等 ID；Bundle 根本身不能与资源条目冲突。

资源 ID 在 API 中直接是 `string`。Core 仍然会在读取 Store、写入资源和解析 Bundle 时执行运行时格式校验，但没有单独的 `ResourceId` TypeScript 类型。

构建期和运行时都会执行 Store Item 校验。Boot 会在 JSON 解析后再次校验，因为 HTML 内容属于外部持久化输入，不能只依赖 TypeScript 类型。

## 4. readonly 和 effective 资源

当前实现不再使用 `variant: "original" | "shadow"` 或 `editable` 字段。资源覆盖关系由同一个 ID 下的只读版本和可写版本表达：

| 物理版本 | effective 资源 |
| --- | --- |
| 只有只读版本 | 只读版本 |
| 只有可写版本 | 可写版本 |
| 同时有只读和可写版本 | 可写版本 |

Runtime 和 Core 的 effective 选择规则都是：同一个 ID 下，可写资源优先于只读资源。这个可写版本不要求被命名为 `shadow`，也不要求和只读版本位于同一个 Bundle 中。

典型的只读资源覆盖结构如下：

```text
StoreItem[]
├─ ResourceBundle $:/core (readonly: true)
│  └─ Resource $:/core/main.js (readonly: true, 内容为构建版本)
└─ Resource $:/core/main.js (readonly: omitted, 内容为用户修改版本)
```

对 `$:/core/main.js` 的读取结果是顶层可写版本，但 `exportItems()` 仍然保留 Bundle 内的只读版本和顶层可写版本。删除可写版本后，只读版本重新成为 effective 资源，并产生 `reveal` 类型的资源变化。

### 4.1 ResourceStore 的读接口

| API | 语义 |
| --- | --- |
| `get(id)` | 返回资源或 Bundle；资源 ID 与 Bundle ID 不允许冲突。 |
| `getResource(id)` | 返回 effective `Resource` 的副本。 |
| `getBundle(id)` | 返回 Bundle 的副本，其 `entries` 会按当前 effective 资源解析。 |
| `listResources(query?)` | 返回全部 effective 资源，按 ID 排序，可按 ID、MIME、前缀或 `fields.resourceType` 查询。 |
| `listBundles()` | 返回 Bundle 快照，Bundle 条目的内容按 effective 资源解析。 |
| `getResourceVersions(id)` | 返回同一 ID 的物理版本，包含只读和可写版本。 |
| `exportItems()` | 返回完整的物理 `StoreItem[]`，用于 HTML 持久化。 |
| `subscribe(query, listener)` | 监听 effective 资源的创建、删除、更新和重新显露。 |

Store 对读取结果和导出结果都会做结构化克隆，调用方直接修改返回对象不会改变 Store 内部状态。

### 4.2 写入和删除语义

`ResourceStore.writeResource()` 不要求调用方指定覆盖来源，目标由当前物理版本自动决定：

```text
已有可写版本       -> 更新已有可写版本
只有只读版本       -> 新建可写版本，默认放在顶层 Store
没有任何版本       -> 新建可写资源
```

其他约束：

- 如果 ID 已被 Bundle 根占用，不能写成普通资源。
- `deleteResource()` 只删除可写版本；只有只读版本时会拒绝直接删除。
- 删除可写版本后，如果仍有只读版本，effective 资源会恢复为只读版本。
- `writeBundle()` 可以创建或更新可写 Bundle，但不能修改或覆盖只读 Bundle。
- `addResourceToBundle()` 只能向可写 Bundle 添加可写资源；已有只读版本时可以添加可写版本。
- `removeResourceFromBundle()` 和 `deleteBundle()` 只能操作可写 Bundle；Bundle 非空时不能删除。

## 5. content 和 fields

### 5.1 content.data 编码

`content.data` 在 JSON 中始终是字符串。Runtime 将以下 MIME 类型视为文本：

- `text/*`
- `application/javascript`
- `application/json`
- `application/xml`
- `image/svg+xml`

JavaScript、TypeScript 和 JSX 资源会在 Runtime Module Loader 中按 MIME 类型编译或执行：

| MIME 类型 | 典型用途 |
| --- | --- |
| `application/javascript` | 已构建的 JavaScript 模块或运行时模块 |
| `text/javascript` | JavaScript 源模块 |
| `text/typescript` | TypeScript 源模块 |
| `text/tsx` | TSX 源模块 |
| `text/jsx` | JSX 源模块 |
| `application/json` | JSON 资源；使用 `with { type: 'json' }` 导入 |
| `text/plain` | 文本资源；使用 `with { type: 'text' }` 或 `with { type: 'text/plain' }` 导入 |
| `text/css` | 样式资源 |

图片等二进制资源在构建期读取为字节，并编码成 Base64 写入 `content.data`。当前 `content/assets` 支持 GIF、ICO、JPEG、PNG 和 WebP 等资源。

### 5.2 fields 的领域约定

`fields` 是开放字典，Core 不把它定义成固定的全局联合类型。当前应用和插件常用的 `resourceType` 包括：

| `fields.resourceType` | 用途 | 常见字段 |
| --- | --- | --- |
| `document` | Markdown 或 MDX 文档 | `contentType`、`documentId`、`parentId`、`slug`、`title`、`system` |
| `component` | 用户组件 | `previewSource` |
| `style` | CSS 或 CSS Module 源样式 | `cssModuleSource`（运行时包装模块使用） |
| `variable` | Workspace 管理的文本变量 | 由变量资源自身的字段决定 |
| `module` | 可被 Runtime 加载的模块 | `sourceLanguage`、`moduleAlias`、`cssModuleSource` |
| `asset` | 图片等二进制资源 | 通常没有额外字段 |

例如，构建得到的文档资源会把正文放在 `content.data`，把文档组织信息放在 `fields`：

```json
{
  "id": "doc_home",
  "readonly": true,
  "content": {
    "mimeType": "text/markdown",
    "data": "# 首页"
  },
  "fields": {
    "resourceType": "document",
    "contentType": "text/markdown",
    "documentId": "doc_home",
    "parentId": null,
    "slug": "首页",
    "title": "首页"
  }
}
```

CSS Module 会产生两条相关资源：一条是原始的 `*.module.css` 样式资源，另一条是 `${sourcePath}.js` 运行时包装模块。包装模块通过 `fields.cssModuleSource` 指向原始样式资源。

## 6. Resource Bundle 的构建规则

构建器先收集资源条目，再将它们转换为 `Resource`。构建产生的资源默认全部是 `readonly: true`。随后 `buildResourceBundleItems()` 按资源 ID 前缀分组：

```text
$:/core/...                 -> Bundle $:/core
$:/plugins/<plugin-id>/...  -> Bundle $:/plugins/<plugin-id>
$:/dependencies/...         -> Bundle $:/dependencies/<package-name>
其他资源                     -> 顶层 loose Resource
```

分组后的 Bundle 具有以下当前语义：

- Core Bundle 的 `bundleType` 是 `core`，ID 为 `$:/core`。
- 插件 Bundle 的 `bundleType` 是 `plugin`，`title` 是插件 ID，`version` 和 `requires` 来自插件定义。
- 插件 Bundle 必须包含且只包含一个 `$:/plugins/<plugin-id>/index.ts` 或 `index.tsx` 入口资源。
- 依赖 Bundle 的 `bundleType` 是 `dependency`，`title` 是包名，`version` 来自依赖构建计划。
- 依赖 Bundle 的 `moduleAliases` 将资源 ID 映射到裸模块说明符，例如 `react` 或 `react/jsx-runtime`。
- Bundle 只保存资源物理组织和构建元数据；Bundle 条目仍然是完整的 `Resource`。

构建链路可以概括为：

```text
content/、packages/、plugins/
        │
        ▼
BuildResourceEntry[]
        │
        ▼
toResources()：补充 Resource 结构并标记 readonly: true
        │
        ▼
buildResourceBundleItems()
        │
        ▼
StoreItem[]：ResourceBundle[] + 顶层 Resource[]
        │
        ▼
buildHtml(StoreItem[], bootScript)
        │
        ▼
dist/lite-wiki.html
```

应用构建还会把运行时编译器、Core 入口、Preview Worker、依赖模块和选中的插件资源一并收集。默认构建会输出编译后的模块；使用 `--source` 时，插件源模块可以保留 TypeScript/JSX 扩展名和源码内容，由浏览器端 Runtime Compiler 在首次加载时处理。

## 7. Boot、Runtime 和 Core 启动链路

启动顺序如下：

```text
script[data-lite-wiki="store"]
        │
        ▼
Boot：JSON.parse + StoreItem 结构校验
        │
        ▼
selectEffectiveResources(StoreItem[])
        │
        ▼
createRecordCatalog(effective resources)
        │
        ▼
createRuntimeModuleLoader(catalog)
        │
        ▼
Runtime Bridge 发布原始 StoreItem[]、effective 资源和 Loader
        │
        ▼
Runtime Loader.import('$:/core/main.js')
        │
        ▼
Core：创建 ResourceStore，加载插件和资源，挂载 Shell
```

### 7.1 Boot

Boot 位于 `packages/boot`，不依赖 Core。它会：

1. 查找 `script[data-lite-wiki="store"][type="application/json"]`。
2. 解析 JSON，并验证每个 Resource、ResourceBundle 和 Bundle 条目。
3. 验证 Bundle ID、资源版本数量、Bundle 嵌套和资源/Bundle ID 冲突。
4. 使用 `selectEffectiveResources()` 将 Bundle 条目和顶层资源展开，并按 ID 选择可写版本。
5. 创建 Runtime Resource Catalog 和 Runtime Module Loader。
6. 通过 `runtimeInitializationApi.setRuntimeBridge()` 发布启动桥接。
7. 加载 `$:/core/main.js`，要求其 default export 是启动函数并执行它。

Boot 只负责启动期的运行时资源视图，不创建 Core 的 `ResourceStore`。

### 7.2 Runtime Module Loader

Runtime Loader 支持：

- 通过精确资源 ID 加载 `$:/...` 模块。
- 解析相对模块路径，并按 `.js`、`.jsx`、`.mjs`、`.ts`、`.tsx`、`.json`、`.css`、`.txt` 顺序尝试扩展名。
- 通过插件资源路径推导 `@lite-wiki/...` 应用模块说明符。
- 通过依赖 Bundle 的 `moduleAliases` 解析第三方裸模块说明符。
- 对 `text/typescript`、`text/tsx` 和 `text/jsx` 在运行时执行类型擦除、JSX 和 import 转换。
- 对带 `with { liteWiki: 'user-resource' }` 的导入按调用方给出的资源 ID 直接读取。
- 对 JSON 和纯文本资源按 import attributes 解析。

如果 Runtime Compiler 尚未通过全局 Runtime API 发布，Loader 会先加载 `$:/core/compiler.js`，执行后读取 Compiler，再继续执行应用模块。

### 7.3 Core

Core 通过 Runtime API 读取 Boot 发布的原始 `StoreItem[]` 和 Module Loader，然后创建：

```ts
new ResourceStore(runtimeApi.readRuntimeBridge())
```

Core 启动时会按以下顺序工作：

1. 初始化本地化。
2. 从 Plugin Bundle 发现插件入口，并校验插件导出的 ID 与 Bundle 中的插件 ID 一致。
3. 启动 HTML 资源持久化监听。
4. 加载插件声明的静态样式和脚本资源。
5. 注册并按依赖顺序启动插件宿主。
6. 找到唯一的 Shell 插件，加载其 `layout` 模块并挂载界面。
7. Shell 挂载后再做一次 HTML Store 同步。

## 8. 浏览器内编辑和 HTML 持久化

`HtmlResourceStorePersistence` 连接 `ResourceStore` 和当前 HTML 文档：

- `start()` 订阅所有资源变更，并先把当前 `exportItems()` 写入 Store 节点。
- 同一个同步批次中的多次写入会合并到一个 microtask 中，再进行一次全量 JSON 同步。
- `pagehide` 和 `visibilitychange(hidden)` 会触发同步，降低移动浏览器关闭页面时丢失修改的概率。
- 同步时更新 `script[data-lite-wiki="store"]` 的文本和 `noscript` 列表。
- `flush()` 会立即执行待同步的写入。

导出 HTML 时，`createApplicationHtmlDocument()` 会：

1. 克隆当前 `document.documentElement`。
2. 删除 `body` 下未带 `data-lite-wiki` 属性的直接子节点，移除运行时 Shell 和临时 DOM。
3. 更新 `<title>`。
4. 将完整的物理 `StoreItem[]` 写回 Store 节点。
5. 根据顶层 Store Item 重新生成 `noscript` 列表。
6. 返回可重新启动的完整 HTML。

`saveApplicationHtml()` 再把这个字符串通过 Blob 下载为 HTML 文件。导出保留只读 Bundle 和可写覆盖资源，不会只保存 effective 资源，从而保证下次打开后仍能删除覆盖并恢复只读版本。

## 9. 序列化和 HTML 安全约束

初始构建和浏览器内导出目前使用两个不同的序列化路径：

### 9.1 Build Host 初始构建

`scripts/lib/html.ts` 将 Store JSON 写入 `<script>` 文本节点前执行：

```ts
JSON.stringify(items).replace(/</g, '\\u003C')
```

这样可以避免资源正文中的 `</script>` 提前关闭 Store 脚本节点。文档标题和 `noscript` 中的资源 ID 使用 HTML 字符转义处理 `&`、`<`、`>`、`"` 和 `'`。

### 9.2 Core 浏览器内同步和导出

`packages/core/src/html.ts` 当前通过：

```ts
script.textContent = JSON.stringify(items)
```

同步 Store，并在导出时通过克隆文档的 `outerHTML` 生成 HTML。这条运行时路径没有复用 Build Host 中的 `replace(/</g, '\\u003C')` 逻辑；如果修改 HTML 导出安全策略，需要同时检查两条序列化路径和对应测试。

Boot 读取 Store 时使用 `JSON.parse()`，因此构建期的 `\\u003C` 会恢复为原始的 `<` 字符。

## 10. 当前 StoreItem 示例

下面的示例展示一个只读 Core Bundle、一个只读构建文档，以及用户对该文档产生的可写覆盖：

```json
[
  {
    "id": "$:/core",
    "readonly": true,
    "bundleType": "core",
    "entries": [
      {
        "id": "$:/core/main.js",
        "readonly": true,
        "content": {
          "mimeType": "application/javascript",
          "data": "export default async function start() {}"
        },
        "fields": {
          "resourceType": "module"
        }
      }
    ]
  },
  {
    "id": "doc_home",
    "readonly": true,
    "content": {
      "mimeType": "text/markdown",
      "data": "# 首页"
    },
    "fields": {
      "resourceType": "document",
      "contentType": "text/markdown",
      "documentId": "doc_home",
      "parentId": null,
      "slug": "首页",
      "title": "首页"
    }
  },
  {
    "id": "doc_home",
    "content": {
      "mimeType": "text/markdown",
      "data": "# 修改后的首页"
    },
    "fields": {
      "resourceType": "document",
      "contentType": "text/markdown",
      "documentId": "doc_home",
      "parentId": null,
      "slug": "首页",
      "title": "首页"
    }
  }
]
```

对这个 Store：

- `getResource('doc_home')` 返回第三项的可写内容。
- `getResourceVersions('doc_home')` 返回只读版本和可写版本。
- `deleteResource('doc_home')` 删除第三项后，第一项只读文档重新生效。
- `exportItems()` 保留三个物理 Store Item，不会把两个版本合并成一个对象。

## 11. 修改数据结构时的检查清单

- 新数据是否属于可持久化的 `StoreItem[]`，还是只属于运行时 DOM 状态？
- 是否使用现有的 `Resource`、`ResourceBundle` 和 `ResourceStore` 契约，而不是重新引入 `ResourceRecord`、`ResourceEntry` 或并行 Snapshot 格式？
- 资源 ID 是否直接使用 `string`，并遵守非空、换行、`NUL` 和全局冲突校验？
- 新业务字段是否放在 `fields`，并使用明确的 `resourceType` 或其他字段命名空间？
- 新的构建资源是否正确设置 `readonly: true`，用户编辑是否产生可写版本？
- 是否需要 Bundle；如果需要，Bundle ID、`bundleType`、条目唯一性和元数据是否满足当前校验规则？
- `content.mimeType` 与 `content.data` 的文本/Base64 编码是否匹配？
- 是否同时检查 Build Host 初始 HTML 和 Core 浏览器内导出的序列化路径？
- 修改 Boot、Runtime、Core、Worker、样式或页面渲染链路后，是否执行 `pnpm typecheck`、`pnpm test`，并按需执行 `pnpm build`？
- 修改 HTML 或资源结构后，是否同步更新 Resource Store 契约测试、Runtime Loader 测试和质量矩阵？
