# LiteWiki `lw://` 资源地址梳理

本文记录当前项目中 `lw://` 资源地址的类型、用途、实际示例以及构建阶段的特殊路径。

扫描基准：2026-10-14。

## 1. 总览

当前实现正式支持 6 种资源类型：

```ts
type ResourceKind =
  | 'document'
  | 'component'
  | 'style'
  | 'system'
  | 'variable'
  | 'vendor'
```

整体路径空间如下：

```text
lw://
├── document/
│   └── 用户可读的文档路径
├── component/
│   └── 用户 JSX / TSX 组件
├── style/
│   └── 用户 CSS Module
├── variable/
│   └── 运行时可写变量文件
├── system/
│   ├── main.js
│   ├── manifest/application.json
│   ├── runtime/lite-wiki.js
│   ├── workspace/documents.json
│   ├── kernel/
│   ├── platform/
│   ├── plugins/
│   ├── shadow/core/
│   └── boot/
└── vendor/
    └── packages/<包名>-<hash>.js
```

资源地址的权威实现位于：

- `src/kernel/resources/resource-address.ts`：资源类型、创建、解析和规范化；
- `src/kernel/resources/resource-resolver.ts`：资源引用和相对路径解析；
- `scripts/lib/paths.ts`：构建阶段的虚拟路径生成；
- `src/platform/browser/index.ts`：浏览器运行时的资源分层和启动；
- `src/platform/persistence/local-store.ts`：HTML 工作区资源的保存和恢复。

## 2. 正式资源类型

| 类型 | 地址格式 | 主要用途 | 当前归属 |
| --- | --- | --- | --- |
| `document` | `lw://document/<文档路径>` | Wiki 文档链接和路由 | Wiki Domain 文档模型 |
| `component` | `lw://component/<路径>.jsx` 或 `.tsx` | 用户组件导入 | Workspace / 用户内容 |
| `style` | `lw://style/<路径>.module.css` | 用户组件的 CSS Module | Workspace / 用户内容 |
| `variable` | `lw://variable/<路径>` | 运行时可读写变量文件 | Runtime 层 |
| `system` | `lw://system/<系统路径>` | 内置模块、插件、资源和元数据 | 只读 System 层 |
| `vendor` | `lw://vendor/<构建产物路径>` | 第三方依赖打包产物 | 只读 Vendor 层 |

资源地址必须包含资源类型、斜杠和非空路径。例如，`lw://component` 本身不是合法资源地址。

路径段会在 canonical URI 中进行编码，斜杠仍然作为路径分隔符。例如，包含中文或空格的路径在规范化后可能变成百分号编码形式；源码和文档中仍然可以使用可读的中文写法。

资源路径本身不能包含：

- 查询参数 `?`；
- fragment `#`；
- 空路径段；
- `.` 或 `..` 路径段；
- 开头或结尾的斜杠；
- 换行。

## 3. `document`：文档资源地址

文档使用用户可读的 canonical path：

```text
lw://document/<文档路径>
```

当前内置文档共有 5 个路径：

```text
lw://document/系统首页
lw://document/系统首页/写作说明
lw://document/系统首页/写作说明/GFM 测试页
lw://document/系统首页/写作说明/MDX 示例
lw://document/系统首页/运行时说明
```

这些文档定义在：

```text
src/plugins/wiki-domain/content/docs.json
```

文档链接可以带 fragment：

```text
lw://document/系统首页/写作说明#某个章节
```

但 fragment 不属于资源地址本身。`parseResourceUri()` 会拒绝带 `#` 或 `?` 的 canonical URI，文档链接由 `parseDocumentReference()` 单独拆分和解析 fragment。

文档的逻辑地址和实际持久化文件不是同一个资源：

```text
lw://document/系统首页/写作说明
lw://system/workspace/documents.json
```

前者是文档路由，后者是当前工作区文档仓库的存储文件。文档记录、标题、slug、父子关系和正文都保存在 `documents.json` 中。

## 4. `component`：用户组件地址

用户组件统一使用：

```text
lw://component/<相对路径>.tsx
lw://component/<相对路径>.jsx
```

当前 `src/plugins/wiki-domain/content/components/` 下实际会生成：

```text
lw://component/Button.tsx
lw://component/Callout.tsx
lw://component/ComposedPanel.tsx
lw://component/StoryLink.tsx
lw://component/TwoColumns.tsx
```

组件预览元数据目前在 `components.json` 中声明了：

```text
lw://component/Callout.tsx
lw://component/StoryLink.tsx
lw://component/TwoColumns.tsx
```

组件之间可以使用相对路径导入：

```tsx
import Callout from './Callout.tsx'
```

相对路径会根据当前组件位置解析成：

```text
lw://component/Callout.tsx
```

组件路径必须以 `.jsx` 或 `.tsx` 结尾，不能包含 `.`、`..`、空路径段或非法文件名字符。

## 5. `style`：用户 CSS Module 地址

用户局部样式统一使用：

```text
lw://style/<相对路径>.module.css
```

当前项目实际存在：

```text
lw://style/ComposedPanel.module.css
```

来源文件是：

```text
src/plugins/wiki-domain/content/components/ComposedPanel.module.css
```

组件中的相对导入：

```tsx
import classes from './ComposedPanel.module.css'
```

会被构建和预览链路解析成：

```text
lw://style/ComposedPanel.module.css
```

需要注意，Workspace UI 自身的 CSS Module 不属于 `lw://style/...`，而属于内置系统资源，例如：

```text
lw://system/plugins/workspace-ui/layout.module.css
lw://system/plugins/workspace-ui/components/Button.module.css
```

区别是：

- `lw://style/...`：用户工作区中的局部样式，可编辑和持久化；
- `lw://system/.../*.module.css`：LiteWiki 自身的内置样式，构建后只读。

## 6. `variable`：运行时变量地址

运行时变量统一位于：

```text
lw://variable/<路径>
```

当前源码、文档和示例中出现过：

```text
lw://variable/theme.json
lw://variable/site.json
```

当前仓库没有预置的变量文件；这些地址主要用于示例、编辑器占位内容和测试。

Runtime API 对变量资源有权限限制：

- 可以读取、列出和监听变量文件；
- 可以写入 `lw://variable/...`；
- 可以删除 `lw://variable/...`；
- 不能通过 Runtime API 写入或删除其他资源类型。

运行时变量保存在 Runtime 层；导出 HTML 时会作为工作区管理资源写回 HTML 中的组件仓库。

## 7. `system`：内置系统资源

`lw://system/...` 是当前使用最广的内置只读资源空间。

### 7.1 固定入口和元数据

```text
lw://system/main.js
lw://system/manifest/application.json
lw://system/runtime/lite-wiki.js
lw://system/workspace/documents.json
```

其中：

- `main.js`：应用主入口；
- `manifest/application.json`：应用 Manifest；
- `runtime/lite-wiki.js`：提供 Runtime API 的模块；
- `workspace/documents.json`：当前工作区文档仓库。

### 7.2 第一方插件资源

Wiki Domain：

```text
lw://system/plugins/wiki-domain/index.js
```

Preview：

```text
lw://system/plugins/preview/index.js
lw://system/plugins/preview/preview-compiler-vendor.js
lw://system/plugins/preview/preview-worker.js
```

Workspace UI：

```text
lw://system/plugins/workspace-ui/index.js
lw://system/plugins/workspace-ui/layout.js
lw://system/plugins/workspace-ui/main.css
```

此外，插件内部的 Kernel、Platform、组件和样式模块也会落在对应的 `lw://system/plugins/...` 路径下。

### 7.3 系统源码和资源

普通系统源码会按 `src/` 相对路径生成：

```text
lw://system/kernel/<路径>.js
lw://system/platform/<路径>.js
lw://system/plugins/<插件>/<路径>.js
```

例如，源码阶段可能出现：

```text
lw://system/kernel/index.ts
lw://system/plugins/wiki-domain/wiki-paths.ts
```

构建后通常会重写为：

```text
lw://system/kernel/index.js
lw://system/plugins/wiki-domain/wiki-paths.js
```

内置语言资源使用：

```text
lw://system/plugins/lite-wiki/locales/zh-CN.json
lw://system/plugins/lite-wiki/locales/en.json
```

应用 Manifest 会扫描这些语言资源，并将它们注册到 Locale Registry。

### 7.4 系统资源与工作区资源的区别

虽然两者都以 `lw://system/` 开头，但下面两类资源的语义不同：

```text
lw://system/plugins/workspace-ui/layout.js
lw://system/workspace/documents.json
```

前者是 LiteWiki 自身的只读代码资源，后者是当前用户工作区的可持久化数据文件。运行时通过路径前缀将 `system/workspace/...` 识别为 Workspace 层。

## 8. `vendor`：第三方依赖资源

第三方依赖会被构建成：

```text
lw://vendor/packages/<包名>-<8位hash>.js
```

实际文件名由依赖包名和解析后的文件路径共同计算 hash，因此不在源码中固定写死。

例如可能生成：

```text
lw://vendor/packages/react-xxxxxxxx.js
lw://vendor/packages/react-dom-xxxxxxxx.js
lw://vendor/packages/i18next-xxxxxxxx.js
```

具体地址应该以生产构建生成的依赖 Store 和 `dist/lite-wiki.build-report.json` 为准。

## 9. 构建阶段的特殊路径

以下路径由 `scripts/lib/paths.ts` 生成，主要服务于构建和模块重写。

### 9.1 Boot 路径

```text
lw://system/boot/<路径>.js
```

用于构建 `src/platform/browser/index.ts` 的启动脚本。Boot 脚本最终会被内嵌到 HTML 中，不一定作为普通 Resource Store 条目保留。

### 9.2 Shadow Core 路径

当前真正的 Shadow Core 前缀是：

```text
lw://system/shadow/core/<路径>.js
```

它对应可选的 `src/shadow/core/` 扩展资源。当前项目的 `src/shadow/` 目录为空，因此暂时没有实际的 Shadow Core 资源。

项目中还出现过：

```text
lw://shadow/...
```

但它不是正式支持的 `ResourceKind`，也不是当前构建器生成的路径。当前真正使用的路径是 `lw://system/shadow/core/...`。`lw://shadow/` 目前只残留在构建报告的判断逻辑中，应视为历史或不一致的前缀。

### 9.3 Runtime 构建路径

```text
lw://system/runtime/<路径>.js
```

当前固定 Runtime 模块是：

```text
lw://system/runtime/lite-wiki.js
```

### 9.4 普通 Source 和 Chunk 路径

普通源码和构建生成的 chunk 也会使用 `lw://system/` 前缀，例如：

```text
lw://system/kernel/index.js
lw://system/_chunks/<name>-<hash>.js
```

这些路径的具体数量和 hash 会随源码、构建模式和依赖变化。

## 10. TypeScript 路径别名

`tsconfig.app.json` 中配置了以下开发工具链别名：

```json
{
  "lw://component/*": [
    "./src/plugins/wiki-domain/content/components/*"
  ],
  "lw://style/*": [
    "./src/plugins/wiki-domain/content/components/*"
  ],
  "lw://system/runtime/lite-wiki.js": [
    "./src/platform/browser/runtime-module.ts"
  ],
  "lw://system/*": [
    "./src/*"
  ]
}
```

这些配置只负责 TypeScript 和编辑器解析，不会新增资源类型，也不会单独生成新的运行时命名空间。

源码中常见的：

```text
lw://system/kernel/index.ts
lw://system/plugins/wiki-domain/types.ts
```

属于源码阶段的模块 specifier；构建插件会根据输出路径将其重写为对应的 `.js` 地址。

## 11. 一句话区分

```text
lw://document/...  文档路由
lw://component/... 用户组件
lw://style/...     用户 CSS Module
lw://variable/...  运行时变量
lw://system/...    LiteWiki 内置系统和工作区元数据
lw://vendor/...    第三方依赖构建产物
```

其中最容易混淆的是：

- `lw://document/...` 是文档逻辑地址，文档数据实际保存在 `lw://system/workspace/documents.json`；
- `lw://style/...` 是用户样式，系统自己的 CSS Module 使用 `lw://system/...`；
- `lw://system/shadow/core/...` 是当前 Shadow Core 路径，`lw://shadow/...` 不是正式资源类型；
- `lw://vendor/...` 的具体文件名由构建阶段动态生成，不能按固定路径依赖。
