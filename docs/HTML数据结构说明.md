# LiteWiki HTML 数据结构说明

本文按当前实现说明 LiteWiki 的单 HTML 数据结构、资源 Store、Resource Bundle、Boot/Runtime 启动链路，以及浏览器内编辑后的 HTML 持久化语义。

当前实现的核心数据类型是 `StoreItem[]`，不是独立的 `ResourceSnapshot`、`ResourceRecord` 或 `ResourceEntry` 类型。资源 ID 在 TypeScript 中直接使用 `string`；“资源 ID”只是业务概念，不是额外的类型别名。

相关实现：

- HTML 构建：[scripts/lib/html.ts](../scripts/lib/html.ts)
- 应用构建：[scripts/lib/build-lite-wiki.ts](../scripts/lib/build-lite-wiki.ts)
- HTML 运行时持久化：[packages/core/src/html.ts](../packages/core/src/html.ts)
- 插件 HTML 输出契约：[packages/core/src/plugins.ts](../packages/core/src/plugins.ts)
- 无脚本降级插件：[plugins/noscript/src/html.ts](../plugins/noscript/src/html.ts)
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
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>LiteWiki MVP</title>
  </head>
  <body>
    <script data-lite-wiki="store" type="application/json">
      [StoreItem[] JSON]
    </script>
    <script data-lite-wiki="bootstrap" type="module">
      [Boot 内联模块]
    </script>
    <noscript data-lite-wiki="plugin-html" data-lite-wiki-plugin="@lite-wiki/noscript">
      <ul>
        <li>[顶层 StoreItem.id]</li>
      </ul>
    </noscript>
  </body>
</html>
```

默认构建包含 `@lite-wiki/noscript` 插件，节点由同一个 `data-lite-wiki` 属性区分：

| 节点           | 标记值        | 内容和用途                                                                   |
| -------------- | ------------- | ---------------------------------------------------------------------------- |
| Store 数据     | `store`       | `StoreItem[]` 的 JSON，是应用资源数据的持久化入口。                          |
| Boot           | `bootstrap`   | 浏览器加载后首先执行的内联 ES Module。                                       |
| 插件 HTML 输出 | `plugin-html` | 插件根据当前 Store 生成的静态内容；`data-lite-wiki-plugin` 标识所属插件 ID。 |

`noscript` 插件列出的是顶层 Store Item 的 ID：普通资源的 ID 或 Bundle 根的 ID；Bundle 内的 `entries` 不会逐条展开到这个列表中。显式选择插件时可以省略它，例如 `pnpm build --plugins minimal-shell` 不生成降级列表，`pnpm build --plugins minimal-shell,noscript` 则生成列表。

插件在 `package.json.liteWiki.html` 声明独立的 `src/html.ts` 模块，默认导出一个或多个 `body` 直接子节点。运行入口 `src/index.ts` 只负责服务契约与激活，不参与 HTML 生成：

```ts
export default [
  {
    tagName: 'noscript',
    render({ items, document }, element) {
      const list = document.createElement('ul')
      for (const item of items) {
        const entry = document.createElement('li')
        entry.textContent = item.id
        list.append(entry)
      }
      element.replaceChildren(list)
    }
  }
]
```

`render()` 接收当前 `StoreItem[]`、宿主提供的 `Document` 和宿主创建的目标 `HTMLElement`，同步填充节点，不返回字符串或 Promise。渲染器使用传入文档的 DOM API，不依赖全局 `document`、Node 模块、React 或插件注册和激活状态。构建、运行时同步和导出使用同一渲染器，按插件 ID 排序，再按插件内声明顺序输出。每项声明只包含
`tagName` 和 `render`；标签必须是小写标签名，不能使用 `html`、`head` 或 `body`。void element 可以通过渲染器设置属性。Build Host、插件 CLI 和运行时宿主都会校验声明。

Core 负责创建节点、设置 `data-lite-wiki="plugin-html"` 和 `data-lite-wiki-plugin="<plugin-id>"`、同步内容，以及清理不再声明的节点和多余节点。同一插件的同标签节点按 DOM 顺序依次复用，每项声明消费一个现有节点，允许一个插件声明多个相同标签的节点。渲染器通过 `createElement()`、`textContent`、`setAttribute()` 和
`replaceChildren()` 操作 DOM，不再拼接 HTML 或向 `innerHTML` 写入字符串。`noscript` 插件用 `li.textContent` 写入资源 ID，普通元素的文本和属性转义由 DOM 序列化处理。

Build Host 在 `scripts/lib/html.ts` 中创建 jsdom 文档，页面骨架、元数据、Store 和 Boot 节点都用 DOM API 创建，并调用 Core 共用的 `syncApplicationHtmlDocument()` 和 `serializeApplicationHtmlDocument()`。jsdom 及其类型包仅作为根项目开发依赖，用于构建和测试；Core、Boot、Runtime 和插件不会导入它。浏览器使用原生
DOM，两端通过显式传入 `Document` 共用同一套逻辑。

HTML 中的 Store 节点是运行时读取资源的唯一持久化入口。声明式插件 HTML 是从 Store 派生的静态输出，不作为资源读取来源。运行时创建的 Shell DOM 和其他未标记的 `body` 直接子节点都不属于持久化数据。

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
  /** 公开模块说明符到 Bundle 内 ResourceId 的映射。 */
  moduleAliases?: Readonly<Record<string, string>>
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
  /** 从包声明生成，包含入口、HTML、静态资源和 Worker。 */
  manifest: PluginManifest
}

interface DependencyResourceBundle extends ResourceBundle {
  bundleType: 'dependency'
  title: string
  version: string
  /** 裸模块说明符到 Bundle 内 ResourceId 的映射。 */
  moduleAliases: Readonly<Record<string, string>>
}
```

### 2.1 Resource 字段

| 字段               | 含义                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------- |
| `id`               | 全局资源身份。资源 ID 直接使用字符串，路径部分按业务约定解释。                         |
| `readonly`         | 物理资源是否只读。省略时等同于可写。                                                   |
| `content.mimeType` | 内容的 MIME 类型。Runtime 根据它决定按模块、JSON、文本或其他资源处理。                 |
| `content.data`     | 始终是字符串；文本资源保存原文，二进制资源保存 Base64。                                |
| `fields`           | 开放的业务元数据。资源分类、标题、父文档等信息放在这里，而不是扩展 Resource 顶层结构。 |
| `createdAt`        | 可选的创建时间，通常是 ISO 8601 字符串。                                               |
| `updatedAt`        | 可选的更新时间，通常是 ISO 8601 字符串。                                               |

### 2.2 ResourceBundle 字段

Bundle 是资源的物理组织方式，不是另一种资源内容格式。Bundle 根保存容器身份和 Bundle 元数据，`entries` 只允许放 `Resource`，不能嵌套另一个 Bundle。

常见 Bundle ID 为：

| Bundle 类型 | Bundle ID                        | 主要元数据                          |
| ----------- | -------------------------------- | ----------------------------------- |
| Core        | `$:/core`                        | `bundleType: "core"`                |
| 插件        | `$:/plugins/<plugin-id>`         | `title`、`version`、`manifest`      |
| 第三方依赖  | `$:/dependencies/<package-name>` | `title`、`version`、`moduleAliases` |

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

| 物理版本             | effective 资源 |
| -------------------- | -------------- |
| 只有只读版本         | 只读版本       |
| 只有可写版本         | 可写版本       |
| 同时有只读和可写版本 | 可写版本       |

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

| API                          | 语义                                                                                    |
| ---------------------------- | --------------------------------------------------------------------------------------- |
| `get(id)`                    | 返回资源或 Bundle；资源 ID 与 Bundle ID 不允许冲突。                                    |
| `getResource(id)`            | 返回 effective `Resource` 的副本。                                                      |
| `getBundle(id)`              | 返回 Bundle 的副本，其 `entries` 会按当前 effective 资源解析。                          |
| `listResources(query?)`      | 返回全部 effective 资源，按 ID 排序，可按 ID、MIME、前缀或 `fields.resourceType` 查询。 |
| `listBundles()`              | 返回 Bundle 快照，Bundle 条目的内容按 effective 资源解析。                              |
| `getResourceVersions(id)`    | 返回同一 ID 的物理版本，包含只读和可写版本。                                            |
| `exportItems()`              | 返回完整的物理 `StoreItem[]`，用于 HTML 持久化。                                        |
| `subscribe(query, listener)` | 监听 effective 资源的创建、删除、更新和重新显露。                                       |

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

| MIME 类型                | 典型用途                                                                     |
| ------------------------ | ---------------------------------------------------------------------------- |
| `application/javascript` | 已构建的 JavaScript 模块或运行时模块                                         |
| `text/javascript`        | JavaScript 源模块                                                            |
| `text/typescript`        | TypeScript 源模块                                                            |
| `text/tsx`               | TSX 源模块                                                                   |
| `text/jsx`               | JSX 源模块                                                                   |
| `application/json`       | JSON 资源；使用 `with { type: 'json' }` 导入                                 |
| `text/plain`             | 文本资源；使用 `with { type: 'text' }` 或 `with { type: 'text/plain' }` 导入 |
| `text/css`               | 样式资源                                                                     |

图片等二进制资源在构建期读取为字节，并编码成 Base64 写入 `content.data`。当前 `content/assets` 支持 GIF、ICO、JPEG、PNG 和 WebP 等资源。

### 5.2 fields 的领域约定

`fields` 是开放字典，Core 不把它定义成固定的全局联合类型。当前应用和插件常用的 `resourceType` 包括：

| `fields.resourceType` | 用途                     | 常见字段                                                           |
| --------------------- | ------------------------ | ------------------------------------------------------------------ |
| `document`            | Markdown 或 MDX 文档     | `contentType`、`documentId`、`parentId`、`slug`、`title`、`system` |
| `component`           | 用户组件                 | `previewSource`                                                    |
| `style`               | CSS 或 CSS Module 源样式 | `cssModuleSource`（运行时包装模块使用）                            |
| `variable`            | Workspace 管理的文本变量 | 由变量资源自身的字段决定                                           |
| `module`              | 可被 Runtime 加载的模块  | `sourceLanguage`、`moduleAlias`、`cssModuleSource`                 |
| `asset`               | 图片等二进制资源         | 通常没有额外字段                                                   |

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
- 插件 Bundle 的 `bundleType` 是 `plugin`；`title`、`version` 和 `manifest.id/version` 自动来自包的 `name/version`。运行时模块不重复维护身份、版本或构建字段。
- `manifest` 包含 `entry`、`assets`、`workers` 和可选 `html`。Worker 的 `entry/bootstrap/modules` 都是包内资源 ID；`modules` 声明该 Worker 需要的独立运行时模块入口。
- 插件 Bundle 必须包含且只包含 `manifest.entry` 指向的 `index.js`、`index.ts` 或 `index.tsx` 入口；Manifest 中列出的 HTML、assets 和 Worker 资源必须存在，且都属于该插件命名空间。
- 依赖 Bundle 的 `bundleType` 是 `dependency`，`title` 是包名，`version` 来自依赖构建计划。
- 依赖 Bundle 的 `moduleAliases` 将裸模块说明符映射到 Bundle 内的资源 ID，例如 `{ "react": "$:/dependencies/react.js", "react/jsx-runtime": "$:/dependencies/react-jsx-runtime.js" }`。多个别名可以指向同一资源。
- Core 和插件 Bundle 的 `moduleAliases` 从包的明确 `exports` 生成，允许公开说明符与实际文件名不同，例如 `@lite-wiki/preview/provider` 指向 `preview-provider.ts`。只发布实际进入运行目录的导出，源码模式保留源码原文。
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
buildHtml(StoreItem[], bootScript, htmlDefinitions)
        │
        ▼
dist/lite-wiki.html
```

应用构建从 Core、插件公开模块、声明的 HTML 和 Worker 入口收集依赖闭包；`build.ts` 只在 Build Host 加载。包的代码依赖可作为未启用 Bundle 随 HTML 交付，活动插件列表由 `$:/core/application.json` 的 `plugins` 数组决定。默认构建会输出编译后的模块；使用 `--source` 时，插件源模块可以保留 TypeScript/JSX
扩展名和源码内容，由浏览器端 Runtime Compiler 在首次加载时处理。

## 7. Boot、Runtime 和 Core 启动链路

启动顺序如下：

```text
script[data-lite-wiki="store"]
        │
        ▼
Boot：JSON.parse + StoreItem 结构校验
        │
        ▼
Boot：Bundle 展开 + 生效资源选择 + moduleAliases 收集
        │
        ▼
Runtime：createRecordCatalog(ModuleResource[], { moduleAliases })
        │
        ▼
createRuntimeModuleLoader(catalog)
        │
        ▼
Runtime Bridge 发布原始快照、最小资源目录和 Loader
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
4. 在 Boot 内展开 Bundle 条目和顶层资源，按 ID 选择可写版本，并收集依赖模块别名、拒绝别名冲突。
5. 将生效资源投影为只包含 `id` 和 `content` 的 `ModuleResource[]`，创建 Runtime Resource Catalog 和 Runtime Module Loader。
6. 通过 `runtimeInitializationApi.setRuntimeBridge(items, catalog, loader)` 一起发布原始快照、最小资源目录和 Loader。
7. 加载 `$:/core/main.js`，要求其 default export 是启动函数并执行它。

Boot 只负责启动期的运行时资源视图，不创建 Core 的 `ResourceStore`。

`RuntimeResource`、`RuntimeResourceBundle` 和 `RuntimeStoreItem` 是 Boot 内部的快照类型，定义和校验位于 `packages/boot/src/resources.ts`。`RuntimeResource.fields` 是可选的 `Readonly<Record<string, unknown>>`；提供时必须是非 null、非数组的对象。完整元数据和原始资源版本保留在启动快照中，交给 Core 解析。

### 7.2 Runtime Module Loader

Runtime 只接收已整理的资源目录和别名映射，不解释快照或 Bundle，也不选择资源版本。它定义的 `ModuleResource` 只包含 `id`、`content.mimeType` 和 `content.data`；Preview Worker 同样使用这个接口。`readRuntimeRecords()` 返回目录中的最小资源记录。

Runtime Loader 支持：

- 通过精确资源 ID 加载 `$:/...` 模块。
- 解析相对模块路径，并按 `.js`、`.jsx`、`.mjs`、`.ts`、`.tsx`、`.json`、`.css`、`.txt` 顺序尝试扩展名。
- 通过调用方提供的 `moduleAliases` 映射解析 Core、插件和第三方裸模块说明符，不推导插件身份或公开文件名。
- 对 `text/typescript`、`text/tsx` 和 `text/jsx` 在运行时执行类型擦除、JSX 和 import 转换。
- 对带 `with { liteWiki: 'user-resource' }` 的导入按调用方给出的资源 ID 直接读取。
- 对 JSON 和纯文本资源按 import attributes 解析。

如果 Runtime Compiler 尚未通过全局 Runtime API 发布，Loader 会先加载 `$:/core/compiler.js`，执行后读取 Compiler，再继续执行应用模块。

### 7.3 Core

Core 通过 Runtime API 读取原始启动快照和 Module Loader。`readRuntimeBridge()` 返回 `unknown`，由 `ResourceStore.fromSnapshot()` 按 Core 自己的 `Resource`、`ResourceBundle` 和 `StoreItem` 定义解析并校验，Core 不依赖 Boot 的快照类型或 Bundle 判定函数。顶层资源和 Bundle 条目中省略的 `fields` 会补为 `{}`
，已有元数据保持原样。Runtime Bridge 中的原始快照保持不变。

Core 启动时会按以下顺序工作：

1. 初始化本地化，解析应用启用组合。
2. 校验 Bundle 与 Manifest 身份，加载启用插件的纯运行时描述与独立 HTML 模块。
3. 在任何写入方启动前建立 HTML 持久化监听，并加载 Manifest 声明的静态资源。
4. 提供固定的 Core ApplicationHost API，读取启用插件的运行模块；插件业务 API 由普通 import 和各插件自己的初始化规则提供。
5. 发出 `activate` 生命周期调用，只接收 Core 的 Shell 扩展和插件停止入口。插件自己的对象、命令和注册设施不进入 Core 注册表。
6. 检查只有一个 `IApplicationShell` 并调用 `mount`；布局文件由插件自己选择和导入。
7. 同步 HTML Store 后通过 ApplicationHost.onReady 通知 Core 应用已就绪；这不是业务事件总线。

## 8. 浏览器内编辑和 HTML 持久化

`HtmlResourceStorePersistence(resourceStore, htmlDefinitions, document)` 连接 `ResourceStore` 和明确传入的 HTML 文档：

- `start()` 订阅所有资源变更，并先把当前 `exportItems()` 写入 Store 节点。
- 同一个同步批次中的多次写入会合并到一个 microtask 中，再进行一次全量 JSON 同步。
- `pagehide` 和 `visibilitychange(hidden)` 会触发同步，降低移动浏览器关闭页面时丢失修改的概率。
- 同步时更新 `script[data-lite-wiki="store"]` 的文本，再用当前插件的 `html` 渲染器更新静态节点；包含 `noscript` 插件时会同步降级列表。
- `flush()` 会立即执行待同步的写入。

导出 HTML 时，`createApplicationHtmlDocument()` 会：

1. 克隆传入文档的 `documentElement`。
2. 删除 `body` 下未带 `data-lite-wiki` 属性的直接子节点，移除运行时 Shell 和临时 DOM。
3. 更新 `<title>`。
4. 将完整的物理 `StoreItem[]` 写回 Store 节点。
5. 使用传入的当前插件和顶层 Store Item 重新生成插件 HTML 输出，并移除失效节点。
6. 返回可重新启动的完整 HTML。

Core 内部的 `saveApplicationHtml()` 接收 Store、独立的 HTML 定义和标题，通过 Blob 下载 HTML。Shell 使用注入的 `ApplicationHost.saveHtml()` 导出；`context.host.listPlugins()` 只返回 Manifest 元数据，不返回渲染器或插件实现。导出保留只读 Bundle 和可写覆盖资源，不会只保存 effective 资源，从而保证下次打开后仍能删除覆盖并恢复只读版本。

## 9. 序列化和 HTML 安全约束

初始构建、浏览器内同步和导出共用 DOM 创建逻辑，并在最终输出时使用同一个 HTML 序列化入口。

### 9.1 DOM 中的文本

`syncApplicationHtmlDocument()` 通过下面的方式同步 Store，当前 DOM 中始终保留原始 JSON：

```ts
script.textContent = JSON.stringify(items)
```

文档标题、资源 ID 和属性通过 DOM API 赋值，不需要手写 HTML 实体转义。普通元素的 `textContent` 在 HTML 序列化时会转义 `<` 和 `&`，属性由属性序列化规则处理。

### 9.2 最终 HTML 序列化

`script` 使用原始文本规则，即使 `type="application/json"`，其 `textContent` 也不会在 HTML 序列化时自动转义。下面的赋值在当前 DOM 中是安全的，但直接输出 `outerHTML` 并重新解析会提前闭合 Store 节点：

```ts
script.textContent = JSON.stringify({ content: '</script><p>资源正文</p>' })
```

因此，`serializeApplicationHtmlDocument()` 克隆待序列化的根节点，仅在副本中的 Store JSON 文本上执行：

```ts
store.textContent = (store.textContent ?? '').replace(/</g, '\\u003C')
```

随后只格式化 `html`、`head` 和 `body` 三层结构。`head` 的直接子元素每项一行，缩进两个空格；`body` 的直接子元素每项一行，不缩进。每个直接子元素完整输出原始 `outerHTML`，不递归格式化子树，因此脚本、JSON、插件内容和嵌套文本保持原样。构造和同步 DOM 时不插入格式化用的空白 TextNode。

页面骨架保持分行，重复序列化保持相同格式，最终添加标准 HTML doctype 和文件末尾换行。这是文件序列化边界的处理，不改变当前 DOM 中的 JSON 原文，也不改变 Resource Store 或插件渲染输入。构建和导出使用相同规则，避免 `</script>`、`<!--` 和 `<script>` 等正文影响 HTML script tokenizer。

Boot 读取 Store 时使用 `JSON.parse()`，因此序列化后的 `\\u003C` 会恢复为原始的 `<` 字符。测试会重新解析构建和导出的 HTML，确认完整 Store、特殊字符和无脚本资源列表均可还原。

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

## 10. 构建目标与预算

生产目标编译并压缩插件模块，源码目标保留 TypeScript 类型、注释和排版；Worker 的 bootstrap 和独立运行时入口仍生成 JavaScript。两个目标都使用同一 Manifest 与服务协议。

生产应用代码预算为 1,000,000 字节，源码目标为 1,200,000 字节；HTML、vendor、Worker 和重复资源等其余预算一致。构建报告 `performanceBudget.mode` 和 `limits` 明确记录目标及实际应用的限制。
