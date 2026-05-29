# LiteWiki 功能规格文档

## 1. 文档目的

本文档基于当前仓库实现更新，用于描述 LiteWiki 现阶段已经落地的功能、运行边界和技术结构。文档以 `src/`、`boot/`、`scripts/` 下的实际代码为准，不再保留未实现的目标态描述。

## 2. 项目概述

LiteWiki 是一个面向浏览器本地运行的单文件 Wiki/文档系统。生产构建会把应用代码、运行时模块、依赖模块和静态资源打包进一个 `dist/lite-wiki.html`，用户可直接打开该 HTML 使用。文档内容保存在浏览器 `localStorage`，不依赖服务端。

### 2.1 核心特性

- 单 HTML 交付，构建产物可离线打开。
- 以文档工作区的方式组织内容，支持创建、编辑、删除、搜索和打开多个页面。
- Markdown、MDX、JSX、HTML、纯文本都在浏览器内预览。
- 预置文档来自 `src/data/wiki.json`，并在启动时额外生成一篇“运行时索引”文档。
- UI 文案支持简体中文和英文。

### 2.2 运行形态

| 形态 | 入口 | 当前行为 |
|------|------|----------|
| 开发模式 | `pnpm dev` | 启动 Vite 开发服务器，`#lite-wiki/runtime` 指向 `src/dev-runtime.ts` |
| 生产构建 | `pnpm build` | 先执行 `pnpm typecheck`，再生成 `dist/lite-wiki.html` |
| 本地预览 | `pnpm preview` | 启动 Node 静态服务器，默认地址为 `http://127.0.0.1:4173/lite-wiki.html` |

## 3. 当前功能规格

### 3.1 文档工作区

当前界面由三部分组成：

- 左侧侧栏：项目标题、新建按钮、搜索框、最近更新列表、全部条目列表。
- 中央工作区：当前页面标题、元信息、内容编辑器。
- 右侧侧栏：`页面信息` 与 `页面预览` 两个标签页。

页面不是“编辑器与预览并排双栏”，而是“中央编辑 + 右侧标签页切换”的结构。

### 3.2 文档管理

| 功能 | 当前行为 |
|------|----------|
| 新建文档 | 点击“新建条目”后进入草稿模式，默认内容类型为 `text/mdx` |
| 打开文档 | 可从左侧列表或正文内部链接打开文档 |
| 保存文档 | 显式点击“保存”后写入 `localStorage` |
| 取消编辑 | 编辑已有文档时恢复到最近一次保存内容；新建草稿时返回上一个已打开页面 |
| 删除文档 | 仅对已存在文档生效，删除前弹出确认框 |
| 搜索文档 | 按标题和正文做不区分大小写的即时过滤 |
| 标题去重 | 保存时如果标题重复，会自动追加 ` 2`、` 3` 等后缀 |

补充说明：

- 系统启动时会把本地草稿和系统预置文档合并，缺失的系统文档会补回。
- “打开的页面”列表会维护当前工作区已打开的条目集合，新建草稿会以临时项显示。
- 如果正文中的内部链接指向一个不存在的标题，点击后会直接创建同名草稿。

### 3.3 编辑与预览

| 能力 | 当前行为 |
|------|----------|
| 编辑器 | 基于 CodeMirror 6，支持自动换行、占位提示和按主题切换暗色样式 |
| 内容类型切换 | 右侧“页面信息”面板中可切换文档的 `contentType` |
| 实时预览 | 右侧“页面预览”标签页渲染当前编辑态，不必先保存 |
| 状态提示 | 顶部和页面元信息都显示“就绪 / 未保存”状态 |
| 元信息 | 展示内容类型、系统/普通文档、更新时间、创建时间、字符数 |

编辑器当前的语言支持是增量实现：

- `text/html` 使用 HTML 语言扩展和自动闭合标签。
- `text/markdown` 与 `text/mdx` 使用 Markdown 扩展。
- `text/jsx` 与 `text/plain` 当前没有额外语法扩展，只保留基础编辑能力。

### 3.4 内容类型与渲染规则

| 内容类型 | 值 | 当前预览方式 |
|----------|----|--------------|
| Markdown | `text/markdown` | 通过 `@mdx-js/mdx` 以 `md` 模式编译，并启用 `remark-gfm` |
| MDX | `text/mdx` | 通过 `@mdx-js/mdx` 编译为程序模块 |
| JSX | `text/jsx` | 先经过 `sucrase` 转译，再作为 ESM 模块执行 |
| HTML | `text/html` | 放入带 `sandbox=""` 的 `iframe[srcdoc]` 中独立渲染 |
| 纯文本 | `text/plain` | 直接以 `<pre>` 展示 |

JSX 文档还有额外限制：

- 必须显式包含 `export default`。
- 当前不支持除 `export default` 之外的其他 `export`。
- `text/html` 和 `text/plain` 不能作为可导入模块被其他文档引用。

### 3.5 文档内链接与模块导入

#### 3.5.1 正文内部链接

- Markdown / MDX / JSX 渲染阶段会替换 `<a>`。
- 相对链接如 `[运行时说明](运行时说明)` 会被视为内部文档跳转。
- `https://`、`mailto:`、`tel:` 等链接按外链处理，在新标签页打开。

#### 3.5.2 受控组件导入

MDX / JSX 可导入内置受控组件：

```mdx
import {Callout, StoryLink, TwoColumns} from '#lite-wiki/mdx'
```

当前内置组件如下：

| 组件 | 作用 |
|------|------|
| `Callout` | 信息提示块，支持 `info` / `success` / `warn` / `danger` |
| `StoryLink` | 显式打开指定标题的内部链接按钮 |
| `TwoColumns` | 双列内容容器 |

#### 3.5.3 跨文档导入

MDX / JSX 可导入其他文档的默认导出：

```jsx
import Button from '#lite-wiki/docs/Button'
```

当前规则：

- 导入目标按文档标题解析。
- 导入链会递归编译。
- 检测到循环导入时直接报错，不做自动解环。
- 找不到目标文档时直接报错。

### 3.6 错误处理

Markdown / MDX / JSX 预览有统一的错误反馈能力：

- 编译失败时展示错误标题、错误信息、行列号、片段摘录和提示。
- 如果之前有一次成功渲染结果，新的编译错误会保留上一版可用预览。
- 运行时异常同样会显示错误卡片，并尽量保留上一版可用结果。

HTML 和纯文本类型不经过同一套模块编译错误边界。

### 3.7 主题与语言

#### 3.7.1 主题

- 支持 `light`、`dark`、`system` 三种选项。
- 当前实现通过 `<html data-theme>` 控制页面主题。
- 用户手动选择主题后只保存在当前页面会话内，刷新后不会恢复。
- HTML 预览会继承当前页面的 `data-theme` 值，但不会注入应用自己的内容样式文本。

#### 3.7.2 语言

- 支持 `zh-CN` 和 `en`。
- 启动时根据 `navigator.languages` / `navigator.language` 检测初始语言。
- 切换语言后会同步更新 `<html lang>`。
- 当前没有把语言偏好持久化到 `localStorage`。

### 3.8 预置文档

首次启动时，系统文档来自两部分：

1. `src/data/wiki.json` 中的 7 篇种子文档。
2. 启动时根据当前运行时组件清单生成的 1 篇“运行时索引”文档。

因此，默认情况下会看到 8 篇系统文档：

- 系统首页
- 写作说明
- MDX 示例
- Button
- JSX 示例
- JSX 导入示例
- 运行时说明
- 运行时索引

## 4. 系统架构

### 4.1 技术栈

| 类别 | 技术 |
|------|------|
| 运行时框架 | React 19 |
| 类型系统 | TypeScript 6 |
| 开发服务器 | Vite 8 |
| 生产打包 | Rolldown 1 |
| UI 基础组件 | `@ark-ui/react` |
| 编辑器 | CodeMirror 6 |
| MDX 编译 | `@mdx-js/mdx` + `remark-gfm` |
| JSX 转译 | `sucrase` |
| 国际化 | `i18next` + `react-i18next` |
| CSS 处理 | `lightningcss` |

### 4.2 目录结构

```text
lite-wiki/
├── boot/                          # 单 HTML 自举层
│   ├── boot.ts
│   ├── runtime-common.ts
│   └── runtime-module.ts
├── docs/
│   └── LiteWiki功能规格.md
├── scripts/
│   ├── build.ts
│   ├── preview.ts
│   └── lib/
│       ├── build-lite-wiki.ts
│       ├── code-artifacts.ts
│       ├── collect.ts
│       ├── dependencies.ts
│       ├── html.ts
│       ├── react-compiler-plugin.ts
│       ├── resources.ts
│       ├── rolldown-plugin.ts
│       └── vite-dev-plugin.ts
├── src/
│   ├── main.tsx
│   ├── main.css
│   ├── dev-runtime.ts
│   ├── config/
│   │   └── site.json
│   ├── data/
│   │   └── wiki.json
│   ├── core/
│   │   ├── code-editor.tsx
│   │   ├── document-module-runtime.tsx
│   │   ├── document-styles.ts
│   │   ├── i18n.ts
│   │   ├── mdx-components.tsx
│   │   ├── mdx-renderer.tsx
│   │   └── ui/
│   │       ├── hooks/useColorScheme.ts
│   │       ├── layout.css
│   │       └── layout.tsx
│   ├── features/wiki/
│   │   ├── components/DocumentRenderer.tsx
│   │   ├── lib/wiki-content.ts
│   │   ├── lib/wiki-storage.ts
│   │   └── types.ts
│   └── languages/
│       ├── en.ts
│       └── zh-CN.ts
├── public/
├── index.html
└── dist/
    └── lite-wiki.html
```

### 4.3 运行时路径与装载方式

| 场景 | `#lite-wiki/runtime` 指向 |
|------|---------------------------|
| 开发模式 | `src/dev-runtime.ts` |
| 生产构建 | `boot/runtime-module.ts` 生成的运行时模块 |

生产构建中的核心装载方式：

- 构建阶段把源码模块、依赖模块和资源文件收集为运行时组件仓库。
- `boot/boot.ts` 在浏览器中读取组件仓库。
- 可导入模块会被转成 `Blob URL`，再通过动态 `import()` 启动应用。
- 页面入口固定为 `$:/main.js`，全局样式入口固定为 `$:/main.css`。

### 4.4 页面布局

```text
┌─────────────────────────────────────────────────────────────────┐
│ 左侧侧栏              │ 中央编辑区                 │ 右侧信息/预览 │
├───────────────────────┼────────────────────────────┼───────────────┤
│ 项目标题              │ 顶部面包屑与保存操作       │ 页面信息      │
│ 新建条目按钮          │ 页面标题输入               │ 页面预览      │
│ 搜索框                │ 页面元信息                 │               │
│ 最近更新              │ CodeMirror 编辑器          │               │
│ 全部条目              │                            │               │
│ 底部状态摘要          │                            │               │
└─────────────────────────────────────────────────────────────────┘
```

### 4.5 数据流

```text
wiki.json 种子文档 ─┐
                    ├─> createInitialWorkspace ─> React 状态
localStorage 草稿 ──┘                                │
                                                     ├─> 左侧列表 / 打开的页面
                                                     ├─> 中央编辑器
                                                     └─> 右侧预览

保存操作 ───────────────────────────────────────────> localStorage
文档预览 ─────────────────────> 浏览器内编译模块 / iframe 渲染
```

## 5. 配置与数据模型

### 5.1 站点配置

文件：`src/config/site.json`

```json
{
  "title": "LiteWiki 文档系统",
  "storageKey": "lite-wiki:entries:v2"
}
```

| 字段 | 说明 |
|------|------|
| `title` | 页面标题和工作区标题 |
| `storageKey` | 文档草稿的本地存储键名 |

### 5.2 运行参数

当前仓库没有自定义环境变量配置。相关端口行为来自工具默认值或脚本内常量：

- `pnpm dev` 使用 Vite 默认开发端口。
- `pnpm preview` 固定监听 `127.0.0.1:4173`。

### 5.3 文档数据结构

```ts
type LiteWikiDocument = {
  title: string
  text: string
  contentType: 'text/html' | 'text/jsx' | 'text/markdown' | 'text/mdx' | 'text/plain'
  createdAt: string
  updatedAt: string
  system?: boolean
}
```

补充说明：

- 外部读取到的 `contentType` 会先归一化；非法值会回退到 `text/mdx`。
- `system: true` 表示系统预置文档或运行时索引文档。

## 6. 开发与构建流程

### 6.1 开发模式

`pnpm dev` 的当前行为：

1. 启动 Vite。
2. 通过 `vite.config.ts` 把 `#lite-wiki/runtime` 映射到 `src/dev-runtime.ts`。
3. 使用 `scripts/lib/vite-dev-plugin.ts` 兼容 CSS `with {type: 'css'}` 与 JSON `with {type: 'json'}` 导入。
4. 应用入口直接从源码模块运行。

当前开发模式没有额外启动自定义 SSE 服务器。

### 6.2 生产构建

`pnpm build` 的当前行为：

1. 执行 `pnpm typecheck`。
2. 从 `src/` 收集源码模块与资源文件。
3. 分别构建应用模块、运行时模块和第三方依赖模块。
4. 对 CSS / JSON / TXT 资源做内联资源组件处理。
5. 生成单文件 `dist/lite-wiki.html`。

最终产物里包含：

- 组件仓库脚本。
- 依赖仓库脚本。
- 启动自举脚本。
- 运行时通过 `importmap + Blob URL` 还原模块依赖关系。

### 6.3 本地预览

`pnpm preview` 会启动一个简单的 Node HTTP 服务器：

- 根路径 `/` 会重定向到 `/lite-wiki.html`。
- 响应头统一设置 `Cache-Control: no-store`。
- 服务仅用于查看 `dist/` 下的产物。

## 7. 浏览器要求

当前实现依赖以下浏览器能力：

- ES Modules 与动态 `import()`
- `Blob` 与 `URL.createObjectURL`
- `localStorage`
- `matchMedia('(prefers-color-scheme: dark)')`
- `iframe[srcdoc]`
- `CSSStyleSheet` / `document.adoptedStyleSheets`（主界面样式依赖该能力）

当前代码没有为整个主界面提供完整的非 Constructable Stylesheet 降级方案。

## 8. 数据持久化与边界

### 8.1 当前持久化范围

| 内容 | 是否持久化 | 方式 |
|------|------------|------|
| 文档列表与内容 | 是 | `localStorage` |
| 主题选择 | 否 | 仅保存在当前页面 DOM 状态 |
| 语言选择 | 否 | 仅保存在当前运行时状态 |

### 8.2 当前限制

- 没有文档导入/导出能力。
- 没有版本历史、撤销栈持久化或协作编辑。
- 没有服务端存储。
- HTML 预览采用隔离 iframe，当前不会同步注入应用内容样式文本。
- JSX 文档不支持命名导出。
- 检测到循环文档导入时会直接报错。
- 只能同时编辑一个当前页面，虽然可以维护多个“打开的页面”入口。

### 8.3 可继续扩展的方向

- 增加文档导入/导出。
- 为主题和语言加入持久化。
- 补齐 JSX 编辑体验与语法支持。
- 为 HTML 预览同步更完整的共享样式。
- 增加移动端和窄屏布局优化。
