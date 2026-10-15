# Wiki Domain 与 Document Organization 架构说明

> 当前实现基线：2026-10-15。本文以 `plugins/wiki-domain/`、`plugins/document-organization/`、其直接消费者和当前构建脚本为准。

## 1. 定位

`@lite-wiki/wiki-domain` 是 LiteWiki 的内容领域插件，负责描述“文档、用户组件、局部样式”这些内容实体本身。它不决定文档之间采用树、Tag、图谱还是其他组织方式，也不负责 React Shell、编辑器界面、Preview Worker 或具体的 Resource Store 实现。

它当前承担四类职责：

- 定义文档、组件、样式和内容类型；
- 生成和校验文档 ID；
- 提供组件、样式和静态 import 的通用内容工具；
- 通过插件 Contribution 暴露内容领域服务，并提供 Wiki Domain 自己的语言资源。

插件自身只有一个运行时入口：[`src/index.ts`](../plugins/wiki-domain/src/index.ts)。它不是 Shell 插件，也不直接挂载页面；注册时只向 `PluginHost` 提供 `wiki-domain.services/default` 服务贡献。

## 2. 在整体架构中的位置

```text
                    Application Host / PluginHost
                              │
          register + activate wiki-domain / document-organization
                              │
                              ▼
       wiki-domain.services + document-organization.services
                       │                  │
                       │                  ├── Workspace UI：创建、编辑、移动、保存
                       │                  ├── Preview：内容类型、路径和文档引用解析
                       │                  └── TiddlyWiki Shell：读取组织后的种子
                       │
                       ▼
              Wiki Domain 纯领域逻辑和资源适配
                       │
              ┌────────┴─────────┐
              ▼                  ▼
       lw://home/...       lw://state/workspace/documents.json
       组件/样式/变量        文档元数据和正文记录
```

依赖方向如下：

```text
@lite-wiki/core
       ▲
       │ 地址、资源类型和资源引用解析
       │
@lite-wiki/wiki-domain
       ▲
       │
@lite-wiki/document-organization
       ▲             ▲
       │             │
Workspace UI      Preview / TiddlyWiki Shell
```

`wiki-domain` 只依赖 `@lite-wiki/core` 和 `i18next`，不依赖 React、Core 的 Platform 实现、Document Organization 或其他插件。Document Organization 只依赖 Core 和 Wiki Domain；Workspace UI 和 Preview 通过组织插件使用当前的树状组织策略。

## 3. 模块职责

| 模块 | 职责 | 主要消费者 |
| --- | --- | --- |
| [`index.ts`](../plugins/wiki-domain/src/index.ts) | 插件定义、服务 Contribution 类型和 ID、打开文档事件协议出口 | PluginHost、Workspace UI、Shell |
| [`types.ts`](../plugins/wiki-domain/src/types.ts) | 内容实体和内容类型 | 所有 Wiki 相关插件 |
| [`document-id.ts`](../plugins/wiki-domain/src/document-id.ts) | 文档 ID 生成和校验 | Document Organization、Workspace UI |
| [`wiki-paths.ts`](../plugins/wiki-domain/src/wiki-paths.ts) | 组件和样式资源路径的规范化、校验和解析 | Workspace UI、Preview |
| [`component-imports.ts`](../plugins/wiki-domain/src/component-imports.ts) | 静态 import/export-from 扫描、组件/CSS Module 依赖解析和路径重写 | Preview、组件重命名 |
| [`component-template.ts`](../plugins/wiki-domain/src/component-template.ts) | 新建组件源码模板和导出函数名校验 | Workspace UI |
| [`wiki-content.ts`](../plugins/wiki-domain/src/wiki-content.ts) | 内容类型、默认值、编辑器提示、图标和标题辅助逻辑 | Workspace UI、Preview |
| [`services.ts`](../plugins/wiki-domain/src/services.ts) | 聚合对外领域服务 | PluginHost、Workspace UI |
| [`protocol.ts`](../plugins/wiki-domain/src/protocol.ts) | `lite-wiki:open-document` 事件名和负载类型 | Workspace UI、内容组件、Shell |
| `locales/` | Wiki Domain 自己的中英文文案 | Core Localization、Workspace UI |

应用默认示例内容不属于这个插件，位于仓库根目录 `content/`，由应用构建层收集。

当前树状组织策略位于 [`plugins/document-organization/`](../plugins/document-organization/)，其 `services.ts` 提供文档路径、父子关系、链接解析、工作区变更和资源种子转换。

## 4. 核心数据模型

### 4.1 三类工作区实体

工作区运行时实体由 `LiteWikiEntity` 联合类型表示：

| 实体 | 逻辑身份 | 内容 | 路径规则 |
| --- | --- | --- | --- |
| `LiteWikiDocument` | `doc_...` ID | Markdown 或 MDX | 内容实体本身不携带组织关系 |
| `OrganizedDocument` | 继承文档内容实体 | Markdown 或 MDX | 当前由 Document Organization 根据 `parentId + slug` 计算 `canonicalPath` |
| `LiteWikiUserComponentEntity` | 相对文件路径 | JSX 或 TSX 源码，以及可选 `previewSource` | `lw://home/**/*.jsx` 或 `lw://home/**/*.tsx` |
| `LiteWikiUserStyleEntity` | 相对文件路径 | CSS Module 源码 | `lw://home/**/*.module.css` |

Seed 与 Entity 的区别是：Seed 是从资源或 JSON 读取的外部形态，Entity 是经过内容类型、标题和运行时字段规范化后的内容形态。`OrganizedDocument` 是 Document Organization 在此基础上附加当前组织策略字段后的工作区形态。

### 4.2 当前树状组织策略的文档身份和 canonical path

下面的父子关系和 canonical path 都属于 `document-organization` 插件，不属于 `wiki-domain` 内容模型。

文档 ID 与显示路径分离：

- `createDocumentId()` 生成 `doc_` 前缀的稳定 ID；
- `parentId` 建立树关系；
- `slug` 只表示当前节点名称，不能包含 `/`；
- 从根节点递归拼接 slug，得到 `canonicalPath`；
- 文档标题 `title` 可以与 slug 不同，但路径唯一性由 canonical path 决定。

`buildDocumentCanonicalPathMap()` 会在一次计算中检查：

- ID 是否重复或格式非法；
- `parentId` 是否指向存在的文档；
- 父级关系是否形成循环；
- 两个文档是否生成相同的 canonical path。

因此，重命名祖先文档会自动改变所有后代文档的路径，但不会改变它们的 ID。

### 4.3 资源地址

Wiki Domain 使用 Core 的 `lw://` 地址协议：

- 文档、组件、样式和变量统一位于 `lw://home/...`；
- 文档元数据位于 `lw://state/workspace/documents.json`；
- 文档的 `canonicalPath` 是逻辑路径，转换成资源引用时使用 `createHomeResourceUri()`，由 Core 负责编码和规范化；
- `parseDocumentReference()` 同时接受普通文档路径和 `lw://home/...` 引用，并保留 `#fragment`；
- 组件和样式路径要求位于 `home` host 下，并分别校验 `.jsx/.tsx` 与 `.module.css` 后缀。

这里的 `home` 是资源命名空间，不是插件目录。插件代码本身仍属于 `lw://system/plugins/...`，Wiki 内容才属于 `lw://home/...`。

## 5. 工作区初始化和持久化

### 5.1 从资源读取种子

Document Organization 的 `readWorkspaceSeeds()` 接受 Core 定义的 `ApplicationResourceEntry[]`，不直接依赖 Resource Store。它按以下规则读取：

1. 查找 `lw://state/workspace/documents.json`；
2. 校验 `format === "lite-wiki"` 和 `schemaVersion === 2`；
3. 将 JSON 中的文档记录规范化为文档 Seed；
4. 从 `lw://home/` 下的 `.jsx/.tsx` 资源读取系统组件 Seed；
5. 从 `lw://home/` 下 `type === "text/css"` 的资源读取系统样式 Seed；
6. 变量文件不转换为实体，而是作为资源继续由 Workspace UI 按 `resourceType: "variable"` 处理。

无文档状态文件时，函数返回空的文档、组件和样式集合。状态文件存在但格式不符合当前 schema 时直接报错；当前项目处于早期开发阶段，没有额外的旧格式兼容分支。

### 5.2 构造初始工作区

Document Organization 的 `createInitialWorkspace()` 处理顺序是：

```text
WorkspaceSeeds
    │
    ├─ 文档内容类型、标题、slug 规范化
    ├─ 过滤旧的“运行时索引”系统文档
    ├─ 计算全部文档 canonicalPath
    ├─ 规范化组件和样式路径/内容类型
    └─ 选择 activeEntityPath 和最多两个最近打开项
```

初始激活项优先选择第一篇文档，其次是第一个组件或样式。打开项从所有实体按 `updatedAt` 排序，最多保留两个，并确保初始激活项位于其中。

### 5.3 将工作区写回资源

Document Organization 的 `replaceWorkspaceResourceEntries()` 不直接写 Store，而是返回新的资源条目数组。它先删除组织插件管理的条目，再生成当前工作区快照：

- 一条 `lw://state/workspace/documents.json`，保存文档元数据和正文；
- 每个组件一条 `lw://home/...tsx` 或 `lw://home/...jsx`；
- 每个样式一条 `lw://home/...module.css`；
- 变量文件原样保留，同时补充默认 `resourceType: "variable"`。

Workspace UI 负责把返回值交给 Core 的保存能力。这样 Core 只处理通用资源和 HTML 持久化，不需要知道 Wiki 文档、组件或样式的领域结构。

## 6. 文档变更逻辑

### 6.1 提交重命名/移动

`commitDocumentWorkspaceMutation()` 是文档树变更的事务式领域函数：

1. 用下一版文档集合重新计算 canonical path；
2. 对比旧文档，生成 `oldPath -> newPath` 的 `pathChanges`；
3. 调用 `renameDocumentReferencesInWorkspace()`；
4. 重写所有文档正文、组件源码和组件 `previewSource` 中的文档引用；
5. 只为实际发生内容变化的实体更新 `updatedAt`。

引用重写针对 `lw://home/` 前缀做边界扫描，支持裸引用、尖括号引用、URL 编码路径和 fragment。它会避免误改类似 `notlw://home/...` 或更长路径前缀的文本，但不是完整 Markdown/MDX AST 重写器。

### 6.2 删除保护

`deleteDocumentFromWorkspace()` 只允许删除叶子文档。目标不存在时报错；目标仍有子文档时报错；只有没有后代时才从集合中移除。这样可以避免删除父文档时隐式丢失整棵子树。

### 6.3 文档链接解析

`resolveDocumentReferencePath()` 支持两种形式：

- 普通路径：先规范化，再在当前文档集合中做 canonical path 精确匹配；
- `lw://home/...`：交给 Core 的 `resolveResourceReference()`，只在当前文档资源集合中解析。

fragment 只用于引用展示和跳转，不参与文档实体路径匹配。

## 7. 组件和 CSS Module 依赖逻辑

### 7.1 静态 import 扫描

`component-imports.ts` 没有引入完整 JavaScript Parser，而是实现了一个针对路径重写场景的轻量扫描器。它：

- 支持静态 `import`；
- 支持 `export ... from`；
- 跳过单行注释、块注释、字符串和模板字符串；
- 不把动态 `import()` 纳入静态依赖闭包；
- 返回原始 specifier 的位置，能够在不改动其他源码的情况下做局部替换。

### 7.2 组件重命名

`renameComponentReferencesInWorkspace()` 会扫描所有文档、组件源码和组件预览源码：

- 绝对 `lw://home/...tsx` 组件引用直接替换目标路径；
- `./`、`../` 组件引用先解析为绝对逻辑路径，再按新文件位置重新计算相对路径；
- 相对 CSS Module 引用也会随着组件移动重新计算；
- 组件的 `parent` 如果指向旧路径，会同步指向新路径。

它只处理可静态识别的组件和本地 CSS Module 引用，动态导入以及无法验证的外部模块不会被自动重写。

### 7.3 新建组件

`component-template.ts` 生成最小的 `export default function` 模板。组件标题必须能直接作为 JavaScript/TypeScript 函数名，并且不能是保留字；文件名则由 `createUniqueComponentPath()` 根据标题清洗为 PascalCase，冲突时追加 `-2`、`-3` 等后缀。

## 8. 内容类型和内置种子

### 8.1 内容类型

当前支持：

- 文档：`text/markdown`、`text/mdx`，默认 `text/mdx`；
- 组件：`text/jsx`、`text/tsx`，默认 `text/tsx`；
- 样式：`text/css`。

`wiki-content.ts` 还集中提供内容类型选项、编辑器 placeholder、预览加载提示、标题裁剪、字符数、图标和初始文档正文，避免 Workspace UI 自己复制这些领域规则。

### 8.2 内容种子目录

```text
content/
├─ documents.json               文档元数据和正文种子
├─ components.manifest.json     组件预览参数元数据
└─ components/
   ├─ Button.tsx
   ├─ Callout.tsx
   ├─ StoryLink.tsx
   ├─ TwoColumns.tsx
   ├─ ComposedPanel.tsx
   └─ ComposedPanel.module.css
```

应用构建会排除根目录 `content/` 的普通源码收集，然后由 [`scripts/lib/application-content.ts`](../scripts/lib/application-content.ts) 将它转换为：

- `lw://state/workspace/documents.json`；
- `lw://home/...tsx` / `lw://home/...jsx` 组件资源；
- `lw://home/...module.css` 样式资源。

`components.manifest.json` 只保存组件的 `previewSource` 和示例路径；实际组件源码仍来自 `content/components/`。`StoryLink` 使用 `lite-wiki:open-document` 字符串协议派发 DOM CustomEvent，因为内容组件会作为受控预览资源运行，不能直接导入插件源码中的 `protocol.ts`。

独立执行 `lite-wiki-plugin build .` 时，插件 CLI 只构建 Wiki Domain 的领域源码；根目录 `content/` 由应用构建器单独注入，不会被打包成 Wiki Domain 插件资源。

## 9. 插件服务和协作边界

### 9.1 Contribution

入口插件注册：

```text
type = wiki-domain.services
id   = default
value = wikiDomainServices
```

当前服务集合由 [`services.ts`](../plugins/wiki-domain/src/services.ts) 聚合，包括：

- 文档身份：`createDocumentId`；
- 组件/样式路径：`createComponentPath`、`createUniqueComponentPath`、`getComponentFileName`、`getComponentRelativePath`；
- 内容：`normalizeTitle`。

当前树状组织服务由 [`plugins/document-organization/src/services.ts`](../plugins/document-organization/src/services.ts) 聚合，包括文档路径、父子关系、文档引用解析、工作区变更、资源种子转换和组件引用维护。

Workspace UI 在注册阶段分别读取两个服务 Contribution，并在自身命令层组合使用。这样内容规则和组织规则彼此独立，UI 命令只编排状态和平台能力。

### 9.2 事件协议

`protocol.ts` 定义：

```ts
openDocumentEventName = 'lite-wiki:open-document'
type OpenDocumentEvent = { path: string }
```

Workspace UI 同时监听 PluginHost Event 和 DOM CustomEvent；内容组件通过 DOM 事件请求打开文档，TiddlyWiki Shell 通过 Host Event 发出相同语义的打开请求。事件只表达“打开哪个路径”，不携带文档实体或 UI 状态。

### 9.3 当前直接导入关系

| 消费者 | 使用方式 | 依赖内容 |
| --- | --- | --- |
| Workspace UI | Contribution + 子路径导入 | 初始化、命令、实体类型、路径、内容类型、资源读写和事件 |
| Preview | Document Organization + Wiki Domain 子路径导入 | 组织后的文档类型、文档链接和组件静态 import 解析 |
| TiddlyWiki Shell | Document Organization 子路径导入 | `readWorkspaceSeeds()`、路径解析和打开文档事件 |
| Core | 仅被插件反向使用 | Core 提供地址和资源契约；Core 不依赖任何业务插件 |

其中最后一条是架构边界：Core 不能为了保存 HTML 或创建 Application Host 而导入 Wiki Domain；Wiki Domain 负责把自己的领域对象转换为通用资源条目，再交给平台保存。

## 10. 构建和运行时流程

```text
pnpm build
    │
    ├─ first-party-plugin-catalog 发现 wiki-domain / document-organization 插件定义
    ├─ Build Host 收集选中插件的 TS/TSX 模块
    ├─ 特殊收集根目录 content/
    │    ├─ documents.json -> lw://state/workspace/documents.json
    │    ├─ components/* -> lw://home/*.tsx / *.jsx
    │    └─ *.module.css -> lw://home/*.module.css
    ├─ 生成 Application Manifest 和单 HTML
    └─ Browser Host 启动 PluginHost
         ├─ wiki-domain.register() 注册内容服务
         ├─ document-organization.register() 注册组织服务
         ├─ preview.register() 注册 Preview Provider
         └─ workspace-ui.activate() 读取资源，创建初始工作区并挂载 Shell
```

运行时初始化的关键顺序是：

1. Browser Host 从 HTML 中恢复 Application Resource Store；
2. PluginHost 注册并启动 Wiki Domain、Document Organization、Preview、Workspace UI；
3. Workspace UI 读取 `ApplicationResourceEntry[]`；
4. `readWorkspaceSeeds()` 解析文档、组件和样式；
5. Workspace UI 调用 `documentOrganization.createInitialWorkspace()`；
6. 用户编辑后由 Workspace UI 生成实体快照，调用 `replaceWorkspaceResourceEntries()`；
7. Core Platform 负责 Draft Overlay、持久化和 HTML 保存。

## 11. 关键不变量

- 文档 ID 只能匹配 `doc_...` 格式，且同一工作区不可重复；
- 文档 canonical path 必须唯一，父级必须存在且不能形成环；
- 文档 slug 不包含路径分隔符；
- 组件只能使用 `.jsx` 或 `.tsx`，样式只能使用 `.module.css`；
- 组件和样式资源必须属于 `lw://home/`；
- 删除文档前必须没有子文档；
- 文档/组件重命名只重写可静态识别的本地引用；
- 当前工作区持久化格式固定为 `lite-wiki` schema v2；
- 领域插件只依赖 Core，不反向依赖 Platform、Preview 或 Workspace UI。

## 12. 测试覆盖

当前主要覆盖点如下：

- [`scripts/test-wiki-domain-plugin.ts`](../scripts/test-wiki-domain-plugin.ts)：Wiki Domain 与 Document Organization 插件注册、服务 Contribution、文档 ID、后代查询、重命名提交和停止清理；
- [`scripts/test-document-model.ts`](../scripts/test-document-model.ts)：文档身份、中文标题、重命名、移动、引用重写、循环、重复路径和删除保护；
- [`scripts/test-quality-matrix.ts`](../scripts/test-quality-matrix.ts)：静态 import/export-from 解析、注释/模板字符串/动态 import 边界、资源地址、Preview 和 CSS Module；
- [`scripts/test-architecture-boundaries.ts`](../scripts/test-architecture-boundaries.ts)：Core、Wiki Domain、Preview、Workspace UI 的依赖方向；
- `pnpm --filter @lite-wiki/wiki-domain check`、`pnpm --filter @lite-wiki/wiki-domain build`、`pnpm --filter @lite-wiki/document-organization check` 和 `pnpm --filter @lite-wiki/document-organization build`：两个插件的独立检查与构建。

测试重点不是兼容旧格式，而是验证当前领域约束、资源地址和插件边界在重构后仍然一致。

