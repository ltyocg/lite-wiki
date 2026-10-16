# `@lite-wiki/wiki-domain` 插件设计与功能梳理

> 源码基线：2026-10-15  
> 主要范围：`plugins/wiki-domain/`  
> 协作范围：`plugins/document-organization/`、`plugins/preview/`、`plugins/workspace-ui/`、`plugins/tiddlywiki-shell/`、`packages/core/` 以及相关测试脚本。  
> 证据格式：本文使用“文件路径:行号”标注源码依据；行号以当前工作区源码为准。

## 1. 结论先行

`@lite-wiki/wiki-domain` 是 LiteWiki 的“内容领域插件”，负责定义 Wiki 内容实体以及围绕这些实体的通用规则。它的核心价值不是提供页面，而是为其他插件提供稳定的内容模型、资源地址、内容类型、组件依赖解析和领域协议。

它当前承担六类职责：

1. 定义文档、用户组件、局部样式以及对应 Seed/Entity 类型。
2. 生成和校验文档 ID。
3. 规范化组件与 CSS Module 的 `lw://home/` 资源地址。
4. 定义 Markdown、MDX、JSX、TSX、CSS 的内容类型和编辑辅助信息。
5. 为用户组件生成初始源码，并扫描/重写静态模块导入。
6. 通过 Kernel Contribution 暴露少量跨插件服务，并提供“打开文档”事件协议。

它明确不承担以下职责：

- 不决定文档采用树、标签、图谱还是其他组织方式；当前树状父子关系属于 `document-organization`。
- 不负责资源文件的读取、写回和 schema v2 持久化；当前这些能力属于 `plugins/document-organization/src/local-store.ts`。
- 不负责 Preview Worker、MDX/TSX 编译或 CSS Module 运行时；这些能力属于 `plugins/preview/`。
- 不负责 React Shell、编辑器、侧边栏、保存按钮和 UI 状态；这些能力属于 `plugins/workspace-ui/`。
- 不包含应用默认示例内容；根目录 `content/` 由应用构建层转换为 `lw://state` 和 `lw://home` 资源。

源码依据：

- 插件入口只注册 Wiki Domain 服务，没有 Shell、页面挂载或平台能力使用：`plugins/wiki-domain/src/index.ts:4-23`。
- 插件包只声明 Core 和 i18next 依赖：`plugins/wiki-domain/package.json:13-22`。
- 文档树和存储服务集中在 Document Organization：`plugins/document-organization/src/services.ts:1-30`、`plugins/document-organization/src/local-store.ts:44-74`。
- Preview 编译器直接消费 Wiki Domain 的静态导入解析器：`plugins/preview/src/preview-compiler.ts:1-7`。
- 架构边界测试明确禁止 Wiki Domain 反向依赖 Platform、Preview、Workspace UI 和 scripts：`scripts/test-architecture-boundaries.ts:44-47`。

## 2. 在整体架构中的位置

### 2.1 依赖关系

```mermaid
flowchart TD
    Core[Core Kernel<br/>PluginHost / Resource Address / Contribution]
    Wiki[Wiki Domain<br/>内容模型与通用内容工具]
    Org[Document Organization<br/>树状组织 / 文档链接 / 工作区资源]
    Preview[Preview<br/>MDX/TSX/CSS Module 编译]
    UI[Workspace UI<br/>React Shell / 编辑 / 保存]
    Tiddly[TiddlyWiki Shell<br/>只读 Shell]
    Build[Build Host<br/>插件组合 / Manifest / 内容种子]

    Core --> Wiki
    Wiki --> Org
    Wiki --> Preview
    Wiki --> UI
    Org --> Preview
    Org --> UI
    Org --> Tiddly
    Wiki --> UI
    Build --> Wiki
    Build --> Org
    Build --> Preview
    Build --> UI
```

这个依赖图表达的是“源码和插件依赖”，不是运行时调用的全部方向：

- `wiki-domain` 依赖 `@lite-wiki/core` 的 Kernel 和资源地址协议。
- `document-organization` 在插件声明中显式要求 `@lite-wiki/wiki-domain`：`plugins/document-organization/src/index.ts:4-8`。
- `workspace-ui` 同时要求 Document Organization、Preview 和 Wiki Domain，并在注册阶段读取两个领域服务 Contribution：`plugins/workspace-ui/src/index.ts:11-38`。
- `preview` 通过源码子路径使用 Wiki Domain 的静态导入解析能力：`plugins/preview/src/preview-compiler.ts:1-7`。
- `tiddlywiki-shell` 通过 Document Organization 读取工作区种子，同时从 Wiki Domain 使用打开文档事件协议：`plugins/tiddlywiki-shell/src/layout.ts:11-13`。

### 2.2 资源地址的两层含义

要区分两类路径：

| 路径                  | 含义                 | 典型例子                                                        | 所属层                |
| --------------------- | -------------------- | --------------------------------------------------------------- | --------------------- |
| 插件源码/语言资源路径 | 插件自身的系统资源   | `lw://system/plugins/@lite-wiki/wiki-domain/locales/zh-CN.json` | Build Host / Core     |
| Wiki 内容资源路径     | 用户或应用内容       | `lw://home/Button.tsx`、`lw://home/site.json`                   | Wiki Domain 领域模型  |
| 工作区状态路径        | 文档元数据和正文索引 | `lw://state/workspace/documents.json`                           | Document Organization |

Core 将插件资源放在 `system` host 下：`packages/core/src/kernel/resources/resource-address.ts`；Wiki Domain 的组件和样式则固定使用 `home` host，并通过 `createHostedResourceUri('home', ...)` 生成规范化地址：`plugins/wiki-domain/src/wiki-paths.ts:1-26`。

因此，`@lite-wiki/wiki-domain` 这个插件 ID 不是用户内容的资源命名空间。插件代码属于 `system/plugins`，而内容组件、样式和变量文件属于 `home`。

## 3. 插件包与生命周期

### 3.1 包配置

`plugins/wiki-domain/package.json` 的设计很小而明确：

| 配置       | 当前值                              | 作用                                 |
| ---------- | ----------------------------------- | ------------------------------------ |
| npm 包名   | `@lite-wiki/wiki-domain`            | 插件市场及 workspace 依赖身份        |
| 导出       | `. -> src/index.ts`、`./* -> src/*` | 既支持根入口，也支持按领域模块导入   |
| check      | `lite-wiki-plugin check .`          | 验证插件结构、入口和边界             |
| build      | `lite-wiki-plugin build .`          | 独立构建插件模块                     |
| 运行时依赖 | `@lite-wiki/core`、`i18next`        | Core 契约/资源地址与类型翻译函数     |
| 插件标记   | `liteWiki.kind = "plugin"`          | 供 Build Host 识别为 LiteWiki Plugin |

证据：`plugins/wiki-domain/package.json:1-22`。

值得注意的是，包采用 `./*` 通配导出。根入口只承诺插件定义、服务 Contribution 标识和事件协议；类型、路径、内容工具等公共领域能力由消费者通过子路径导入，例如：

- `@lite-wiki/wiki-domain/types.ts`；
- `@lite-wiki/wiki-domain/wiki-paths.ts`；
- `@lite-wiki/wiki-domain/wiki-content.ts`；
- `@lite-wiki/wiki-domain/component-imports.ts`；
- `@lite-wiki/wiki-domain/component-template.ts`。

这形成了两种公开面：

1. **运行时插件面**：通过 Contribution 与 Event 连接插件宿主。
2. **领域库面**：通过 TypeScript 模块导出类型和纯函数。

### 3.2 插件定义

入口插件对象位于 `plugins/wiki-domain/src/index.ts`：

| 字段                  | 当前实现                  | 设计含义                       |
| --------------------- | ------------------------- | ------------------------------ |
| `id`                  | `@lite-wiki/wiki-domain`  | 全局唯一插件身份               |
| `shell`               | `false`                   | 不提供应用 Shell               |
| `version`             | `1.0.0`                   | 运行时插件版本                 |
| `requires`            | 未声明                    | 不依赖其他插件才能完成自身注册 |
| `register`            | 注册一个服务 Contribution | 向宿主公开领域服务             |
| `activate/deactivate` | 未实现                    | 当前无额外启动/停止副作用      |

入口的核心代码是：

```ts
const wikiDomainPlugin = {
  id: '@lite-wiki/wiki-domain',
  shell: false,
  version: '1.0.0',
  register(context) {
    context.registerContribution(
      wikiDomainServicesContributionType,
      wikiDomainServicesContributionId,
      wikiDomainServices,
    )
  },
}
```

证据：`plugins/wiki-domain/src/index.ts:4-15`。

### 3.3 注册、启动和停止

Core PluginHost 的生命周期是：

```text
PluginHost.register(plugin)
        │
        ▼
PluginHost.start()
        │
        ├─ 按 requires 拓扑排序
        ├─ 依次调用每个插件的 register(context)
        ├─ 再依次调用 activate(context)
        └─ 状态变为 active
        │
        ▼
PluginHost.stop()
        │
        ├─ 逆序 deactivate
        └─ abort 插件生命周期 AbortController，移除 register/activate 期间的注册
```

Wiki Domain 没有 `activate`，所以它在 `register` 阶段完成全部运行时工作：登记 `wiki-domain.services/default`。宿主创建 Contribution 时将其绑定到插件的 `AbortSignal`；停止宿主时，PluginHost 终止该 signal，Contribution 会自动移除：`packages/core/src/kernel/plugin-host.ts`。

这意味着：

- 其他插件只能在宿主启动顺序满足依赖后读取服务。
- 服务不是全局单例变量，而是 PluginHost 管理的 Contribution。
- 插件停止后，服务不再存在；测试在 `host.stop()` 后验证了这一点：`scripts/test-wiki-domain-plugin.ts:78-83`。

## 4. 内容领域数据模型

### 4.1 内容类型集合

Wiki Domain 目前支持三组 MIME-like 内容类型：

| 领域对象 | 类型联合                    | 默认类型   | 可选类型       |
| -------- | --------------------------- | ---------- | -------------- |
| 文档     | `text/markdown`、`text/mdx` | `text/mdx` | Markdown / MDX |
| 用户组件 | `text/jsx`、`text/tsx`      | `text/tsx` | JSX / TSX      |
| 用户样式 | `text/css`                  | `text/css` | 仅 CSS         |

类型联合定义在 `plugins/wiki-domain/src/types.ts:5-12`，默认值和选项定义在 `plugins/wiki-domain/src/wiki-content.ts:11-25`。

### 4.2 三类 Entity

`LiteWikiEntity` 是三类运行时实体的联合：

```text
LiteWikiEntity
├─ LiteWikiDocument
├─ LiteWikiUserComponentEntity
└─ LiteWikiUserStyleEntity
```

| Entity                        | 稳定身份               | 关键字段                                                                | 资源路径                                      |
| ----------------------------- | ---------------------- | ----------------------------------------------------------------------- | --------------------------------------------- |
| `LiteWikiDocument`            | `id`，通常为 `doc_...` | `contentType`、`source`、`title`、时间戳、`kind: "document"`            | 文档的逻辑路径不在 Wiki Domain 内定义为树节点 |
| `LiteWikiUserComponentEntity` | `id` + `path`          | `source`、`previewSource`、`parent`、`contentType`、`kind: "component"` | `lw://home/**/*.jsx` 或 `lw://home/**/*.tsx`  |
| `LiteWikiUserStyleEntity`     | `id` + `path`          | `source`、`parent: null`、`contentType`、`kind: "style"`                | `lw://home/**/*.module.css`                   |

共同字段由 `LiteWikiBaseEntity` 提供：

- `createdAt`；
- `id`；
- `source`；
- `title`；
- `updatedAt`；
- 可选的 `system`。

证据：`plugins/wiki-domain/src/types.ts:14-20`、`plugins/wiki-domain/src/types.ts:35-64`。

### 4.3 Seed 与 Entity 的区别

Seed 是从资源或外部 JSON 进入工作区的输入形态，Entity 是经过规范化并带有 `kind` 的运行时形态：

- Component Seed/Style Seed 的 `contentType` 可选，表示读取时需要归一化。
- Component Seed 携带 `path`、`parent` 和可选 `previewSource`。
- Entity 的内容类型已经收敛为对应的联合类型，并补充 `kind`。
- Document Entity 的身份是 `id`，但父子关系、slug 和 canonical path 不由 Wiki Domain 的基础文档类型承载。

Wiki Domain 的 Seed/Entity 类型定义在 `plugins/wiki-domain/src/types.ts:14-64`；Document Organization 在加载工作区时调用 Wiki Domain 的内容类型和路径函数完成归一化：`plugins/document-organization/src/wiki-storage.ts:58-123`。

### 4.4 Wiki Domain 与 Document Organization 的模型边界

当前树状文档组织通过扩展 Wiki Domain 的文档类型实现：

```ts
type OrganizedDocument = LiteWikiDocument & {
  canonicalPath: LiteWikiDocumentPath
  parentId: string | null
  slug: string
}
```

这组字段的含义是：

- `id`：内容实体的稳定身份，重命名和移动时保持不变。
- `parentId`：树状组织关系。
- `slug`：当前节点在父级下的路径片段。
- `canonicalPath`：从根节点递归拼接 slug 后得到的逻辑路径。

这个扩展类型位于 `plugins/document-organization/src/types.ts:37-50`，而不是 Wiki Domain。这样拆分的直接收益是：Wiki Domain 可以描述“文档是什么”，Document Organization 再描述“文档怎样被组织”。

## 5. 文档 ID：稳定身份而非显示路径

### 5.1 生成规则

`createDocumentId()` 的规则是：

1. 优先使用 `globalThis.crypto.randomUUID()`。
2. 当前环境没有 `randomUUID` 时，使用时间戳和随机字符串组成的回退值。
3. 去除 UUID 中的连字符。
4. 添加 `doc_` 前缀。

结果形如：

```text
doc_550e8400e29b41d4a716446655440000
```

源码：`plugins/wiki-domain/src/document-id.ts:1-4`。

### 5.2 校验规则

`assertDocumentId` 要求：

- 值必须是字符串；
- 必须匹配 `^doc_[A-Za-z0-9-]+$`；
- 失败时抛出包含上下文名称的中文错误。

源码：`plugins/wiki-domain/src/document-id.ts:6-9`。

### 5.3 设计含义

ID 与显示路径分离：

- 文档改名时，ID 不变；
- 文档移动到其他父级时，ID 不变；
- canonical path 可以因祖先改名而变化；
- Document Organization 用 ID 重新计算路径并识别受影响的后代。

Document Organization 在构建 canonical path map 时会逐个校验文档 ID、重复 ID、缺失 parent、循环父级和重复路径：`plugins/document-organization/src/document-model.ts:10-57`。

## 6. Wiki 资源路径与地址规范

### 6.1 类型层的路径定义

Wiki Domain 对路径使用三个 TypeScript 类型别名：

```ts
type LiteWikiDocumentPath = string
type LiteWikiComponentPath = `lw://home/${string}`
type LiteWikiLocalStylePath = `lw://home/${string}.module.css`
```

源码：`plugins/wiki-domain/src/wiki-paths.ts:3-5`。

这三个类型有意表达不同强度：

- 文档路径仍是普通逻辑字符串，因为文档路径规则由组织插件决定。
- 组件路径必须是 `lw://home/` 资源地址。
- 样式路径必须是 `lw://home/` 下以 `.module.css` 结尾的资源地址。

### 6.2 组件路径创建

`createComponentPath(relativePath)` 的处理顺序是：

```text
输入相对路径
    │
    ├─ 去除首部空格和多余首部斜杠
    ├─ 将反斜杠转换为 /
    ├─ 检查空路径、.、..、重复斜杠
    ├─ 检查非法文件字符
    ├─ 检查 .jsx / .tsx 后缀
    └─ 通过 Core.createHostedResourceUri('home', ...) 生成规范地址
```

实现位于 `plugins/wiki-domain/src/wiki-paths.ts:12-16`、`plugins/wiki-domain/src/wiki-paths.ts:106-116`。

组件路径不能：

- 为空；
- 以斜杠开头或结尾；
- 包含空路径段；
- 包含 `.` 或 `..` 路径段；
- 包含重复斜杠；
- 包含 `\\ : * ? " < > |` 等非法文件字符；
- 使用非 `.jsx` / `.tsx` 的后缀。

需要注意：Core 的资源地址层还会统一拒绝查询参数、片段和换行，并对 Unicode/空格进行编码：`packages/core/src/kernel/resources/resource-address.ts:40-68`、`packages/core/src/kernel/resources/resource-address.ts:101-119`。

### 6.3 样式路径创建

`createLocalStylePath(relativePath)` 与组件路径使用相同的基础规范化，但要求严格以 `.module.css` 结尾：

- 创建：`plugins/wiki-domain/src/wiki-paths.ts:23-27`；
- 校验：`plugins/wiki-domain/src/wiki-paths.ts:118-124`；
- 解析：`plugins/wiki-domain/src/wiki-paths.ts:62-78`。

这里的“Local Style”不是指操作系统本地文件，而是指 Wiki 内容侧的本地 CSS Module 资源。

### 6.4 解析和相对路径转换

以下函数负责在资源 URI 与相对路径之间转换：

| 函数                           | 作用                                                    |
| ------------------------------ | ------------------------------------------------------- |
| `createLocalComponentFilePath` | 从组件 URI 得到 `lw://home/...` 形式的本地组件资源路径  |
| `createLocalStylePath`         | 从相对路径创建样式资源 URI                              |
| `parseLocalComponentFilePath`  | 仅接受 `lw://home/` 前缀，再解析为组件路径和相对路径    |
| `parseLocalStyleFilePath`      | 仅接受 `lw://home/` 前缀并校验 `.module.css`            |
| `parseComponentReference`      | 解析任意资源 URI，要求 host 为 `home`，再按组件规则校验 |
| `parseStyleReference`          | 解析任意资源 URI，要求 host 为 `home`，再按样式规则校验 |
| `getComponentRelativePath`     | 从 URI 中取出 Core 解析后的逻辑相对路径                 |
| `getComponentFileName`         | 取组件相对路径最后一段                                  |

源码：`plugins/wiki-domain/src/wiki-paths.ts:18-82`、`plugins/wiki-domain/src/wiki-paths.ts:100-104`。

### 6.5 组件路径唯一化

`createUniqueComponentPath(knownPaths, preferredTitle, extension)` 的算法：

1. 将已知路径放入 Set。
2. 用 `sanitizeComponentFileStem` 将标题清洗为 PascalCase 文件名主体。
3. 清洗结果为空时使用 `Component`。
4. 默认拼接 `.tsx`，也可以指定 `.jsx`。
5. 如果冲突，依次尝试 `-2`、`-3` 等后缀。
6. 每次候选值都重新经过 `createComponentPath` 校验。

源码：`plugins/wiki-domain/src/wiki-paths.ts:84-98`、`plugins/wiki-domain/src/wiki-paths.ts:126-133`。

这个算法有一个明确的语言边界：`sanitizeComponentFileStem` 先保留 Unicode 字母/数字，再将每个词进一步收缩为 ASCII 字母/数字；如果标题只有中文等非 ASCII 字符，最终会回退到 `Component`。这是一种为 JavaScript/TypeScript 文件名和默认导出函数名服务的简化策略，而不是完整的多语言 transliteration。

## 7. 内容类型和编辑辅助逻辑

### 7.1 默认类型和归一化

`wiki-content.ts` 集中管理内容类型，避免 Workspace UI 或其他消费者重复硬编码：

- 文档默认 `text/mdx`；
- 组件默认 `text/tsx`；
- 样式默认 `text/css`；
- 非法或未知输入回退到对应默认值。

实现：`plugins/wiki-domain/src/wiki-content.ts:11-51`。

对应归一化函数：

| 函数                                   | 输入            | 输出                          |
| -------------------------------------- | --------------- | ----------------------------- |
| `normalizeDocumentContentType`         | 任意值          | `text/markdown` 或 `text/mdx` |
| `normalizeComponentContentType`        | 任意值          | `text/jsx` 或 `text/tsx`      |
| `normalizeStyleContentType`            | 任意值          | `text/css`                    |
| `getComponentContentTypeExtension`     | JSX/TSX 类型    | `.jsx` / `.tsx`               |
| `getComponentContentTypeFromExtension` | `.jsx` / `.tsx` | 对应 MIME-like 类型           |

### 7.2 编辑器文案和预览文案

以下函数把领域内容类型映射到 i18next 命名空间：

- `getContentTypeOptions`：根据实体 kind 返回内容类型选项；
- `getContentTypeLabel`：生成下拉框或信息栏显示名称；
- `getEditorPlaceholder`：生成编辑器占位提示；
- `getLoadingLabel`：生成预览加载提示。

实现：`plugins/wiki-domain/src/wiki-content.ts:53-80`。

文案命名空间使用完整插件 ID：

```text
@lite-wiki/wiki-domain:contentTypeMdx
@lite-wiki/wiki-domain:editorPlaceholderTsx
@lite-wiki/wiki-domain:loadingMarkdownPreview
```

中英文资源分别位于：

- `plugins/wiki-domain/src/locales/zh-CN.json:1-20`；
- `plugins/wiki-domain/src/locales/en.json:1-20`。

应用构建会扫描 `lw://system/plugins/<plugin-id>/locales/<locale>.json` 资源，将插件 ID 同时作为 locale namespace：`scripts/lib/application-manifest.ts:18-31`。运行时 i18n 再从 Manifest 注册这些 bundle：`packages/core/src/platform/localization/i18n.ts:51-73`。

### 7.3 标题、计数和图标辅助

Wiki Domain 还提供一批无 UI 框架依赖的纯函数：

| 函数                     | 行为                                                  |
| ------------------------ | ----------------------------------------------------- |
| `normalizeTitle`         | 只做 `trim()`，空白标题会变成空字符串                 |
| `countCharacters`        | 使用展开运算符按 Unicode code point 计数              |
| `getMonogram`            | 标题为空返回 `TW`，否则取前两个字符并转大写           |
| `getEntityIcon`          | 系统实体显示 `S`，组件/样式显示 `C`，文档取标题首字符 |
| `getDocumentIcon`        | 系统文档显示 `S`，普通文档取标题首字符                |
| `createInitialDraftBody` | 根据标题和 i18n 生成初始文档正文                      |

实现：`plugins/wiki-domain/src/wiki-content.ts:83-111`。

这里的边界很重要：Wiki Domain 的 `normalizeTitle` 不负责拒绝空标题；Document Organization 的 `normalizeDocumentTitle` 才会在读取/组织文档时拒绝空标题：`plugins/document-organization/src/document-paths.ts:24-30`。

## 8. 组件模板与导出名约束

### 8.1 初始组件源码

`createInitialComponentSource(title)` 生成最小的默认导出组件：

```tsx
export default function Button() {
  return <div />
}
```

实现：`plugins/wiki-domain/src/component-template.ts:1-7`。

这使 Workspace UI 新建组件时只需要准备标题、ID 和路径，不需要重复拼接 JSX 模板。Workspace UI 的新建编辑状态会调用它：`plugins/workspace-ui/src/workspace-helpers.ts:45-81`。

### 8.2 默认导出函数名校验

`getComponentExportName(title)` 要求标题本身可以直接作为 JavaScript/TypeScript 标识符：

- 首字符必须符合 `[A-Za-z_$]`；
- 后续字符必须符合 `[A-Za-z0-9_$]`；
- 不能是保留字；
- 不能通过自动清洗得到一个“看似可用但与标题不同”的函数名。

保留字集合位于 `plugins/wiki-domain/src/component-template.ts:17-64`，校验逻辑位于 `plugins/wiki-domain/src/component-template.ts:9-15`。

这与路径文件名清洗是两条不同规则：

- `createUniqueComponentPath` 会尝试从标题生成安全的文件名；
- `getComponentExportName` 要求标题直接合法。

Workspace UI 在生成草稿路径时会显式调用 `getComponentExportName`，非法标题会转换为用户可见的错误：`plugins/workspace-ui/src/workspace-helpers.ts:84-112`。因此，当前设计优先保证生成的组件源码可编译，而不是自动为任意自然语言标题生成函数名。

## 9. 静态模块导入分析

`component-imports.ts` 是 Wiki Domain 中最复杂的工具模块。它没有引入完整 JavaScript/TypeScript AST Parser，而是实现了一个面向“依赖发现和路径重写”的轻量词法扫描器。

### 9.1 API 总览

| API                                | 作用                                                |
| ---------------------------------- | --------------------------------------------------- |
| `collectStaticImportStatements`    | 收集静态 import/export-from 的 specifier 和源码位置 |
| `collectModuleSpecifiers`          | 提取去重后的静态模块 specifier                      |
| `rewriteModuleSpecifiers`          | 按 specifier 位置进行局部文本替换                   |
| `resolveComponentDependencyPath`   | 将组件 import 解析为规范组件路径                    |
| `resolveLocalCssModuleFilePath`    | 将 CSS Module import 解析为规范样式路径             |
| `isRelativeImportSpecifier`        | 判断是否为 `./` 或 `../` 相对导入                   |
| `rewriteComponentImportSpecifier`  | 根据组件移动/重命名后的路径生成新导入               |
| `rewriteLocalStyleImportSpecifier` | 根据组件移动后的目录生成新 CSS Module 导入          |
| `createRelativeImportSpecifier`    | 计算两个资源文件间的相对导入                        |

导出位置：`plugins/wiki-domain/src/component-imports.ts:13-166`。

### 9.2 扫描范围

扫描器支持：

```ts
import Button from './Button.tsx'
import './Panel.module.css'
export { default as Button } from './Button.tsx'
export * from './shared.ts'
```

扫描器会跳过：

- 单行注释；
- 块注释；
- 单引号字符串；
- 双引号字符串；
- 模板字符串；
- 模板字符串插值表达式中的嵌套内容。

扫描器不把动态 `import()` 纳入静态依赖集合。入口循环和静态 import/export-from 分支位于 `plugins/wiki-domain/src/component-imports.ts:20-50`；import/export 语句解析位于 `plugins/wiki-domain/src/component-imports.ts:196-234`；注释、字符串和模板字符串跳过逻辑位于 `plugins/wiki-domain/src/component-imports.ts:287-358`。

### 9.3 为什么采用轻量扫描器

它的目标不是完整解析 JavaScript，而是稳定完成两个任务：

1. Preview 编译器需要知道哪些本地组件和 CSS Module 构成当前预览的静态依赖闭包。
2. 文档组织插件移动或重命名组件时，需要在原文中只替换模块 specifier，不破坏其他源码。

因此，扫描结果保留 `specifierStart`、`specifierEnd` 和 `statementEnd`：

```ts
type StaticImportStatement = {
  specifier: string
  specifierEnd: number
  specifierStart: number
  statementEnd: number
}
```

这让 `rewriteModuleSpecifiers` 可以只替换 specifier 区间，而不是重新格式化整段代码：`plugins/wiki-domain/src/component-imports.ts:13-18`、`plugins/wiki-domain/src/component-imports.ts:63-86`。

### 9.4 组件依赖解析

`resolveComponentDependencyPath(specifier, originPath)` 的规则：

1. 如果 specifier 是相对路径且有 originPath，则以 originPath 所在目录为基准解析。
2. 解析出的相对路径必须通过 `createComponentPath`，因此最终必须是 `.jsx` 或 `.tsx`。
3. 如果 specifier 不是相对路径，则尝试按绝对 `lw://home/...` 组件 URI 解析。
4. 任意一步不满足规则都返回 `null`，而不是抛出路径解析错误。

实现：`plugins/wiki-domain/src/component-imports.ts:88-100`、`plugins/wiki-domain/src/component-imports.ts:172-193`。

示例：

```text
origin:   lw://home/forms/Panel.tsx
import:   ../shared/Button.tsx
result:   lw://home/shared/Button.tsx
```

质量矩阵测试覆盖了该行为：`scripts/test-quality-matrix.ts:68-71`。

### 9.5 CSS Module 依赖解析

`resolveLocalCssModuleFilePath` 只接受：

- 绝对的 `lw://home/.../*.module.css`；
- 或相对 originPath 解析后以 `.module.css` 结尾的路径。

实现：`plugins/wiki-domain/src/component-imports.ts:102-114`。

示例：

```text
origin:   lw://home/forms/Panel.tsx
import:   ./Panel.module.css
result:   lw://home/forms/Panel.module.css
```

质量矩阵测试覆盖了该行为：`scripts/test-quality-matrix.ts:72-75`。

### 9.6 移动组件时的导入重写

当组件路径发生变化时，重写逻辑区分两类 specifier：

| 原导入                           | 组件移动后的处理                                 |
| -------------------------------- | ------------------------------------------------ |
| `./Button.tsx` / `../Button.tsx` | 先解析为绝对目标，再按新 origin 重新计算相对路径 |
| `lw://home/Button.tsx`           | 直接替换为新绝对路径                             |
| 相对 CSS Module                  | 只因 origin 目录变化而重新计算相对路径           |
| 动态 `import()`                  | 不参与自动重写                                   |
| 无法确认的外部模块               | 保持原样                                         |

相对路径重写函数位于 `plugins/wiki-domain/src/component-imports.ts:120-166`。Document Organization 使用这些 API 扫描所有文档、组件源码和组件 `previewSource`：`plugins/document-organization/src/component-rename.ts:13-62`、`plugins/document-organization/src/component-rename.ts:65-127`。

### 9.7 与 Preview 的连接

Preview 编译器使用同一套解析器来：

- 收集组件依赖；
- 递归编译组件；
- 识别 CSS Module；
- 识别 `lw://home/*.json` 变量模块；
- 拒绝未支持的 import；
- 检测循环组件导入。

证据：

- 编译器收集依赖：`plugins/preview/src/preview-compiler.ts:171-228`；
- 依赖类型判断：`plugins/preview/src/preview-compiler.ts:344-365`；
- 运行时重写 import：`plugins/preview/src/document-module-runtime.tsx:228-270`。

因此，`component-imports.ts` 是 Preview 和 Document Organization 之间共享的“静态模块语义层”，但它本身不负责编译和运行模块。

## 10. 服务 Contribution 与公共 API

### 10.1 Contribution 标识

Wiki Domain 在根入口公开两个固定标识：

```text
type = wiki-domain.services
id   = default
```

服务对象由 `services.ts` 聚合：

```ts
export const wikiDomainServices = {
  createComponentPath,
  createDocumentId,
  createUniqueComponentPath,
  getComponentFileName,
  getComponentRelativePath,
  normalizeTitle,
} as const
```

证据：`plugins/wiki-domain/src/services.ts:1-18`、`plugins/wiki-domain/src/index.ts:17-23`。

### 10.2 Contribution 中包含什么

| 服务                        | 作用                                 |
| --------------------------- | ------------------------------------ |
| `createComponentPath`       | 创建并校验组件资源路径               |
| `createDocumentId`          | 创建稳定文档 ID                      |
| `createUniqueComponentPath` | 在已知路径集合中生成不冲突的组件路径 |
| `getComponentFileName`      | 从组件路径得到文件名                 |
| `getComponentRelativePath`  | 从组件 URI 得到相对路径              |
| `normalizeTitle`            | 去除标题首尾空白                     |

### 10.3 Contribution 没有包含什么

并非所有 Wiki Domain 函数都进入 Contribution：

- 内容类型归一化仍通过 `wiki-content.ts` 子路径导入；
- 模板和导出名校验仍通过 `component-template.ts` 子路径导入；
- 静态 import 解析仍通过 `component-imports.ts` 子路径导入；
- 样式路径解析等较细粒度函数仍通过 `wiki-paths.ts` 子路径导入。

Workspace UI 在注册阶段消费服务 Contribution，但在编译期同时直接导入子模块：`plugins/workspace-ui/src/index.ts:22-38`、`plugins/workspace-ui/src/workspace-helpers.ts:11-24`。

这说明当前 Contribution 的定位是“跨插件运行时组合的少量稳定服务”，而不是 Wiki Domain 全部函数的远程代理。

## 11. 打开文档事件协议

### 11.1 协议定义

`protocol.ts` 只定义一个事件名和一个最小负载：

```ts
export const openDocumentEventName = 'lite-wiki:open-document'

export type OpenDocumentEvent = {
  path: string
}
```

源码：`plugins/wiki-domain/src/protocol.ts:1-5`。

事件只表达“打开哪个路径”，不携带：

- 文档 Entity；
- 编辑器状态；
- 当前 Shell；
- 组件或文档的完整内容；
- UI 选中状态。

### 11.2 Workspace UI 的事件桥接

Workspace UI 同时支持两种来源：

1. PluginHost EventTarget；
2. 浏览器窗口上的 DOM CustomEvent。

处理流程：

```text
内容组件 window.dispatchEvent(CustomEvent)
                    │
                    ▼
Workspace UI window listener
                    │
                    ├─ 校验 detail.path
                    └─ host.events.dispatchEvent(CustomEvent)
                                      │
                                      ▼
Workspace UI EventTarget listener
                                      │
                                      ▼
parseDocumentReference(path)
                                      │
                                      ▼
openEntity(documentPath)
```

对应源码：

- 事件来源与监听：`plugins/workspace-ui/src/layout.tsx:571-592`；
- 内容组件发出 DOM 事件：`content/components/StoryLink.tsx:3-21`；
- 组件不能直接导入插件源码，因此协议名在内容组件中保持字符串一致：`content/components/StoryLink.tsx:3-5`。

### 11.3 TiddlyWiki Shell 的事件来源

TiddlyWiki Shell 读取条目后，将普通文档路径包装为 `lw://home` URI，再通过 Host EventTarget 发出同一个事件：

`plugins/tiddlywiki-shell/src/layout.ts:653-655`。

这体现了协议的解耦价值：不同内容消费者和不同 Shell 不需要互相依赖，只需要共享事件名和负载契约。

## 12. 构建、Manifest 与语言资源

### 12.1 第一方插件目录

Build Host 在第一方插件目录中直接引入 Wiki Domain 默认插件模块：

- 插件定义来自 `@lite-wiki/wiki-domain`；
- 源码入口是 `plugins/wiki-domain/src/index.ts`；
- Wiki Domain 与 Document Organization 都属于应用默认第一方插件集合。

证据：`scripts/lib/first-party-plugin-catalog.ts:14-31`。

### 12.2 源码目录推导

构建器从入口 URL 推导插件源码目录，并要求入口位于：

```text
plugins/<plugin>/src/index.ts
```

Wiki Domain 的构建源码目录因此是：

```text
plugins/wiki-domain/src
```

实现：`scripts/lib/plugin-build-definition.ts:14-38`。

应用构建会把选中的插件源码目录纳入模块收集，并根据插件依赖生成构建计划：`scripts/lib/build-lite-wiki.ts:55-121`。

### 12.3 Locale 资源路径

Wiki Domain 自身不在 `index.ts` 中手工注册 locale。构建流程会收集插件源码目录中的 JSON 资源，Manifest 生成器再从规范路径识别 locale：

```text
lw://system/plugins/@lite-wiki/wiki-domain/locales/zh-CN.json
lw://system/plugins/@lite-wiki/wiki-domain/locales/en.json
```

Manifest 会为每个 locale 生成：

- `locale`；
- `namespace`，即插件 ID；
- `path`；
- `pluginId`。

实现：`scripts/lib/application-manifest.ts:18-31`。运行时由 Core i18n 读取 Manifest 并注册 bundle：`packages/core/src/platform/localization/i18n.ts:51-73`。

### 12.4 默认示例内容不属于插件源码

应用默认内容的转换入口是 `scripts/lib/application-content.ts`：

- `content/documents.json` -> `lw://state/workspace/documents.json`；
- `content/components/*.jsx|tsx` -> `lw://home/*.jsx|tsx`；
- `content/components/*.module.css` -> `lw://home/*.module.css`；
- `content/components.manifest.json` 提供组件 `previewSource` 元数据。

证据：`scripts/lib/application-content.ts:18-89`、`scripts/lib/application-content.ts:92-110`。

因此，独立构建 Wiki Domain 插件只会构建领域源码和 locale；不会自动把根目录的示例内容变成插件内部资源。

## 13. 运行时协作流程

### 13.1 应用启动

当前应用的核心启动链路可以概括为：

```text
Build Host
  │
  ├─ first-party-plugin-catalog 收集 Wiki Domain 定义
  ├─ 收集插件 TS/TSX 和 locale 资源
  ├─ 生成 Application Manifest
  └─ 生成单 HTML 及模块资源
          │
          ▼
Browser Host / PluginHost
  │
  ├─ register wiki-domain
  │     └─ wiki-domain.services/default
  ├─ register document-organization
  │     └─ document-organization.services/default
  ├─ register preview
  └─ register/activate workspace-ui
        │
        ▼
Workspace UI 从 Contribution 获取领域函数
```

插件宿主的依赖排序由 `requires` 决定：`document-organization` 依赖 Wiki Domain，Workspace UI 依赖两者和 Preview。Core PluginHost 通过拓扑排序保证依赖先注册：`packages/core/src/kernel/plugin-host.ts:323-346`。

### 13.2 创建文档

创建文档时，Wiki Domain 负责其中的“内容领域部分”：

```text
Workspace UI
  │
  ├─ wikiDomain.createDocumentId()
  ├─ documentOrganization.createUniqueDocumentPath()
  ├─ wikiDomain.normalizeTitle()
  ├─ wikiDomain.createInitialDraftBody()
  └─ 创建 EditorState
```

Workspace UI 的创建命令把两个插件的服务合并为一个领域对象：

`plugins/workspace-ui/src/workspace-commands.ts:48-63`。

文档提交时，Workspace UI 再调用 Document Organization 的：

- `createDocumentSlug`；
- `createDocumentPath`；
- `commitDocumentWorkspaceMutation`；
- `replaceWorkspaceResourceEntries`。

这证明文档创建流程是“Wiki Domain 提供内容语义 + Document Organization 提供组织语义 + Workspace UI 负责编排”。

### 13.3 创建组件

创建组件时：

1. Workspace UI 生成候选文件名；
2. Wiki Domain 生成组件路径；
3. Wiki Domain 生成默认组件源码；
4. Wiki Domain 校验默认导出函数名；
5. Preview 在后续渲染阶段使用组件路径和静态导入解析。

对应源码：

- 草稿创建：`plugins/workspace-ui/src/workspace-commands.ts:94-115`；
- 路径和源码：`plugins/workspace-ui/src/workspace-helpers.ts:45-81`；
- 模板：`plugins/wiki-domain/src/component-template.ts:1-15`。

### 13.4 组件移动/重命名

组件路径变化时，Document Organization 负责工作区级变更，但使用 Wiki Domain 提供的静态 import 语义：

```text
Document Organization
  │
  ├─ 找到旧路径/新路径
  ├─ 遍历文档 source
  ├─ 遍历组件 source
  ├─ 遍历组件 previewSource
  ├─ Wiki Domain.collectModuleSpecifiers()
  ├─ Wiki Domain.resolveComponentDependencyPath()
  ├─ Wiki Domain.resolveLocalCssModuleFilePath()
  └─ Wiki Domain.rewriteModuleSpecifiers()
```

实现：`plugins/document-organization/src/component-rename.ts:13-62`、`plugins/document-organization/src/component-rename.ts:65-127`。

### 13.5 文档重命名/移动

文档树变更完全由 Document Organization 处理：

1. 根据 ID、parentId 和 slug 重新计算 canonical path；
2. 找出旧路径到新路径的变化；
3. 重写文档和组件正文中的 `lw://home` 文档引用；
4. 更新确实发生内容变化的实体时间戳；
5. 返回新的工作区快照。

实现：`plugins/document-organization/src/document-workspace.ts:12-44`、`plugins/document-organization/src/document-rename.ts:7-113`。

Wiki Domain 在这个流程中提供的是基础类型、文档 ID 校验、资源地址语义和实体内容模型，而不是树关系算法。

### 13.6 资源持久化

工作区资源写回时，Document Organization 将当前实体转换为通用 `ApplicationResourceEntry`：

- 文档元数据和正文写入 `lw://state/workspace/documents.json`；
- 组件写入 `lw://home/...tsx` 或 `.jsx`；
- 样式写入 `lw://home/...module.css`；
- 变量文件保留并补充 `resourceType: "variable"`。

实现：`plugins/document-organization/src/local-store.ts:61-137`。

Core 只负责通用资源 Store、Draft Overlay 和 HTML 保存，不需要了解 Wiki Entity 的树关系或编辑器字段。

## 14. 关键不变量

以下约束是当前源码实际实现的核心不变量：

### 插件层

- 插件 ID 必须是合法的 npm 包名形式 `name` 或 `@scope/name`；Core 统一校验：`packages/core/src/kernel/plugin-types.ts`。
- Wiki Domain 的运行时 ID 必须是 `@lite-wiki/wiki-domain`。
- Wiki Domain 不是 Shell，不应提供应用挂载入口。
- 服务 Contribution 类型和 ID 固定为 `wiki-domain.services/default`。

### 身份层

- 文档 ID 必须符合 `doc_[A-Za-z0-9-]+`。
- 文档身份 ID 与显示路径分离。
- 同一个 PluginHost 中不能重复注册相同 Contribution type/id。

### 路径层

- 组件和样式资源只能属于 `lw://home/`。
- 组件只能是 `.jsx` 或 `.tsx`。
- 局部样式必须是 `.module.css`。
- 资源路径不能包含空段、`.`、`..`、查询参数、片段或换行。
- Core 负责地址编码；Wiki Domain 负责组件/样式后缀和领域路径规则。

### 内容层

- 文档只能是 Markdown/MDX。
- 组件只能是 JSX/TSX。
- 样式只能是 CSS。
- 组件默认源码必须有合法的 `export default function` 名称。
- CSS Module 和组件依赖只按静态 import 解析；动态 `import()` 不进入当前依赖闭包。

### 组织层

- 文档父级、slug、canonical path 和删除保护由 Document Organization 负责。
- 当前资源持久化格式是 `lite-wiki` schema v2，由 Document Organization 的本地存储适配器校验：`plugins/document-organization/src/local-store.ts:149-160`。
- 这个 schema 不是 Wiki Domain 的基础内容类型，也不应在 Wiki Domain 中重复维护。

## 15. 设计亮点

### 15.1 内容与组织解耦

Wiki Domain 的基础文档只有 ID、内容类型、正文和元数据；父子关系和 canonical path 由另一个插件扩展。这允许未来替换为：

- 平铺文档；
- 标签组织；
- 双向链接图；
- 外部数据库索引；
- 多种组织插件并存。

证据：基础文档类型在 `plugins/wiki-domain/src/types.ts:44-47`，组织扩展在 `plugins/document-organization/src/types.ts:44-50`。

### 15.2 资源地址规则集中

组件、样式、变量和文档引用都围绕 Core 的 `lw://` 地址协议工作。Wiki Domain 不复制 URL 编码、host 校验和路径解码逻辑，而是复用 Core 的资源地址函数：`plugins/wiki-domain/src/wiki-paths.ts:1-2`、`packages/core/src/kernel/resources/resource-address.ts:14-75`。

### 15.3 静态依赖语义可复用

同一套 `component-imports` 规则同时服务于：

- Preview 依赖闭包；
- 运行时模块 URL 重写；
- 组件移动/重命名；
- CSS Module 相对路径重基。

这样可以避免 Preview 认为某个 import 有效、而重命名逻辑又按另一套规则改写的分裂状态。

### 15.4 插件公共面比较克制

根入口只暴露插件身份、服务 Contribution 和事件协议；复杂工具通过子路径导出。这样可以让宿主只依赖少量稳定契约，也保留领域工具的纯函数复用能力：`plugins/wiki-domain/src/index.ts:17-23`、`plugins/wiki-domain/package.json:5-8`。

## 16. 权衡、局限与需要留意的地方

### 16.1 文档路径类型本身较弱

`LiteWikiDocumentPath` 只是 `string`。它没有在 Wiki Domain 层表达“不能以 $ 或 @ 开头”“不能包含 #、?、换行”“slug 不能包含 /”等规则。这些规则在 Document Organization 中实现：`plugins/document-organization/src/document-paths.ts:6-21`、`plugins/document-organization/src/document-paths.ts:78-90`。

这是解耦带来的取舍：

- 优点：Wiki Domain 不绑定某一种文档组织策略。
- 代价：只依赖 Wiki Domain 的消费者无法独立完成完整文档路径校验。

### 16.2 静态扫描器不是完整 AST

`component-imports.ts` 通过词法跳过和 token boundary 完成有限解析，而不是 JavaScript/TypeScript AST。它适合静态路径识别，但不承诺：

- 动态 import；
- 运行时拼接路径；
- 非标准语法下的完整语义；
- 所有未来 JavaScript/TypeScript 语法；
- 对未识别外部模块进行安全重写。

项目质量矩阵明确把动态 import 作为“不进入静态依赖闭包”的边界：`scripts/test-quality-matrix.ts:42-60`。

### 16.3 组件标题存在“文件名清洗”和“函数名直校验”差异

路径生成允许清洗标题并在冲突时追加序号；模板生成则要求标题直接是合法标识符。中文或包含空格的组件标题可能在文件名层有候选值，但在默认导出函数名层被拒绝。

相关实现：

- 文件名清洗：`plugins/wiki-domain/src/wiki-paths.ts:84-98`、`plugins/wiki-domain/src/wiki-paths.ts:126-133`；
- 函数名校验：`plugins/wiki-domain/src/component-template.ts:9-15`；
- Workspace UI 在生成草稿路径时强制校验：`plugins/workspace-ui/src/workspace-helpers.ts:96-112`。

这保证了生成的组件源码可编译，但当前没有提供“显示标题”和“源码函数名”分离的中间模型。

### 16.4 Contribution 不是完整服务门面

运行时 Contribution 只有六个函数，更多能力仍要直接导入子路径。这种方式简单且适合单体构建，但第三方插件如果只通过宿主 Contribution 访问 Wiki Domain，将无法使用所有领域工具。

当前设计更接近：

```text
Contribution = 跨插件运行时组装接口
子路径模块 = 编译期领域工具库
```

证据：`plugins/wiki-domain/src/services.ts:10-17`、`plugins/workspace-ui/src/workspace-helpers.ts:11-24`。

### 16.5 持久化 schema 不属于 Wiki Domain

Wiki Domain 没有自己的 Resource Store 或持久化适配器。当前 `lite-wiki schema v2`、文档资源聚合、变量文件保留和读写校验都位于 Document Organization。这样降低了内容插件对平台的耦合，但也要求任何替换组织插件的实现重新定义存储协议。

证据：`plugins/document-organization/src/local-store.ts:24-28`、`plugins/document-organization/src/local-store.ts:44-73`。

## 17. 测试覆盖

### 17.1 插件注册与服务贡献

`scripts/test-wiki-domain-plugin.ts` 覆盖：

- PluginHost 注册 Wiki Domain 和 Document Organization；
- 启动后能够读取 Wiki Domain 服务 Contribution；
- `createDocumentId` 生成合法 ID；
- Document Organization 能基于 Wiki Domain 类型工作；
- 文档路径修改后 canonical path 更新；
- 停止宿主后两个服务 Contribution 都被清理。

证据：`scripts/test-wiki-domain-plugin.ts:14-28`、`scripts/test-wiki-domain-plugin.ts:30-83`。

### 17.2 静态导入和路径矩阵

`scripts/test-quality-matrix.ts` 覆盖：

- 单引号/双引号 import；
- 注释中的伪 import 不匹配；
- 模板字符串中的伪 import 不匹配；
- `export from`；
- 动态 import 排除；
- 相对组件路径解析；
- 相对 CSS Module 路径解析；
- Unicode 和空格资源地址编码；
- 非法资源 host 和路径拒绝。

证据：`scripts/test-quality-matrix.ts:29-90`。

### 17.3 文档组织联动

`scripts/test-document-model.ts` 进一步覆盖 Wiki Domain 工具与组织插件组合后的行为，包括：

- 组件模板和导出名；
- 文档重命名/移动；
- 文档引用重写；
- 中文路径和编码引用；
- import/export-from 边界；
- 循环父级；
- 重复文档路径；
- 删除父文档保护。

测试入口和组合使用：`scripts/test-document-model.ts:1-8`、`scripts/test-document-model.ts:151-258`。

### 17.4 架构边界

`scripts/test-architecture-boundaries.ts` 会扫描 `packages` 和 `plugins` 下的 TypeScript/TSX import，并验证 Wiki Domain 不依赖 Platform、Preview、Workspace UI 和 scripts：`scripts/test-architecture-boundaries.ts:25-69`。

### 17.5 本次针对性验证

本次整理文档前已执行：

```text
pnpm --filter @lite-wiki/wiki-domain check
pnpm --filter @lite-wiki/document-organization check
pnpm typecheck
```

三项检查均通过。文档本身不改变运行时代码，因此没有为了写文档重新修改源码或构建产物。

## 18. 关键文件索引

| 文件                                                    | 主要职责                                | 阅读建议                    |
| ------------------------------------------------------- | --------------------------------------- | --------------------------- |
| `plugins/wiki-domain/package.json`                      | 包导出、依赖、插件标记、check/build     | 先看包边界                  |
| `plugins/wiki-domain/src/index.ts`                      | 插件定义、Contribution 标识、根入口导出 | 先看运行时入口              |
| `plugins/wiki-domain/src/types.ts`                      | 内容类型、Seed、Entity、路径联合        | 再看数据模型                |
| `plugins/wiki-domain/src/document-id.ts`                | 文档 ID 生成和校验                      | 需要理解稳定身份时看        |
| `plugins/wiki-domain/src/wiki-paths.ts`                 | 组件/样式路径创建、解析、唯一化         | 需要理解资源地址时看        |
| `plugins/wiki-domain/src/wiki-content.ts`               | 内容类型、默认值、i18n 文案、编辑辅助   | 需要理解编辑器语义时看      |
| `plugins/wiki-domain/src/component-template.ts`         | 组件初始源码、默认导出名校验            | 需要理解新建组件时看        |
| `plugins/wiki-domain/src/component-imports.ts`          | 静态 import 扫描、依赖解析和重写        | 需要理解 Preview/重命名时看 |
| `plugins/wiki-domain/src/services.ts`                   | Runtime Contribution 聚合               | 需要理解插件间调用时看      |
| `plugins/wiki-domain/src/protocol.ts`                   | 打开文档事件协议                        | 需要理解 Shell/UI 解耦时看  |
| `plugins/wiki-domain/src/locales/zh-CN.json`            | 简体中文语言资源                        | 需要修改中文文案时看        |
| `plugins/wiki-domain/src/locales/en.json`               | 英文语言资源                            | 需要修改英文文案时看        |
| `plugins/document-organization/src/types.ts`            | 组织层在 Wiki Entity 上增加的字段       | 需要区分领域与组织时看      |
| `plugins/document-organization/src/document-model.ts`   | canonical path、父子关系和循环检测      | 需要理解文档树时看          |
| `plugins/document-organization/src/local-store.ts`      | 工作区资源种子读取与资源写回            | 需要理解持久化时看          |
| `plugins/document-organization/src/component-rename.ts` | 组件移动/重命名联动                     | 需要理解源码引用改写时看    |
| `plugins/preview/src/preview-compiler.ts`               | 消费静态 import 解析并构建依赖闭包      | 需要理解预览时看            |
| `plugins/workspace-ui/src/workspace-helpers.ts`         | 消费内容模板、路径和内容类型工具        | 需要理解编辑器行为时看      |
| `plugins/workspace-ui/src/layout.tsx`                   | 消费事件协议并挂载 UI                   | 需要理解打开文档时看        |
| `scripts/lib/first-party-plugin-catalog.ts`             | 将插件定义纳入第一方组合                | 需要理解构建组合时看        |
| `scripts/lib/application-manifest.ts`                   | 生成插件、locale、Shell Manifest        | 需要理解运行时资源时看      |
| `scripts/test-wiki-domain-plugin.ts`                    | 插件服务和生命周期测试                  | 需要确认注册契约时看        |
| `scripts/test-quality-matrix.ts`                        | import、路径和预览质量矩阵              | 需要确认静态解析边界时看    |
| `scripts/test-architecture-boundaries.ts`               | 模块依赖方向测试                        | 需要确认架构边界时看        |

## 19. 按问题快速定位源码

| 如果要回答这个问题                        | 首先阅读                                                                       |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| “如何创建一个合法文档 ID？”               | `document-id.ts`                                                               |
| “组件为什么必须位于 `lw://home`？”        | `wiki-paths.ts` + Core `resource-address.ts`                                   |
| “组件重命名会不会自动改 import？”         | `component-imports.ts` + Document Organization `component-rename.ts`           |
| “文档重命名为什么会影响子文档路径？”      | Document Organization `document-model.ts` + `document-workspace.ts`            |
| “Preview 如何找到组件依赖？”              | `component-imports.ts` + Preview `preview-compiler.ts`                         |
| “新建组件源码从哪里来？”                  | `component-template.ts` + Workspace UI `workspace-helpers.ts`                  |
| “内容组件如何打开文档？”                  | `protocol.ts` + `content/components/StoryLink.tsx` + Workspace UI `layout.tsx` |
| “默认中文/英文文案如何进入运行时？”       | `locales/*.json` + `application-manifest.ts` + Core i18n                       |
| “默认示例内容是否在插件里？”              | `scripts/lib/application-content.ts`，而不是 `plugins/wiki-domain/`            |
| “为什么 Wiki Domain 不处理文档树和保存？” | `types.ts` + Document Organization `types.ts` / `local-store.ts`               |

## 20. 总结

当前 Wiki Domain 的设计可以概括为：

```text
Wiki Domain
= 内容实体模型
+ 内容类型规则
+ lw://home 内容地址
+ 文档 ID
+ 组件模板
+ 静态模块依赖语义
+ 跨插件服务与事件契约
```

它刻意把“内容是什么”和“内容如何被组织、渲染、编辑、保存”分开：

- Wiki Domain 定义内容领域的原子规则；
- Document Organization 组合这些规则形成文档树和工作区资源模型；
- Preview 把内容和静态依赖编译为可运行预览；
- Workspace UI 把领域能力编排成编辑体验；
- Core 提供插件宿主、资源地址、资源 Store 和持久化平台；
- Build Host 将插件源码、locale 和应用内容打包为最终应用。

因此，理解 Wiki Domain 的最佳入口不是把它当成一个页面插件，而是把它看作 LiteWiki 中“内容协议层”的基础插件：它越保持纯粹，越容易被不同的组织策略、Shell 和 Preview 实现复用。
