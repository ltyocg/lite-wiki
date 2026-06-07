# LiteWiki 功能规格文档

## 1. 文档目的

本文档基于当前仓库实现整理 LiteWiki 的已落地功能、运行边界、数据模型与构建方式。内容以 `src/`、`boot/`、`scripts/`、`entries/` 下的现有代码为准，不再描述已经移除或尚未实现的旧方案。

## 2. 项目概述

LiteWiki 是一个浏览器本地运行的单文件 Wiki / 文档工作台。生产构建会把应用代码、运行时模块、依赖仓库、种子条目和静态资源一起打包到 `dist/lite-wiki.html` 中；用户打开该 HTML 后即可在浏览器中编辑、预览并把本地修改保存到 `localStorage`。

### 2.1 当前核心能力

- 单 HTML 交付，构建产物支持离线打开。
- 同时支持“文档”和“用户组件”两类实体。
- 文档内容支持 `Markdown` 与 `MDX`；组件内容支持 `JSX` 与 `TSX`。
- 编辑器内支持 `doc:<id>` 文档引用补全与 hover 标题提示。
- 预览区会实时渲染当前编辑态，不必先保存。
- 本地草稿与系统种子内容会在启动时合并。
- UI 文案支持简体中文和英文，启动时按浏览器语言自动选择。

### 2.2 运行形态

| 形态 | 入口 | 当前行为 |
|------|------|----------|
| 开发模式 | `pnpm dev` | 启动 Vite 开发服务器，`#lite-wiki/runtime` 指向 `src/dev-runtime.ts` |
| 生产构建 | `pnpm build` | 先执行 `pnpm typecheck`，再生成 `dist/lite-wiki.html` |
| 本地预览 | `pnpm preview` | 启动 Node 静态服务器，默认地址为 `http://127.0.0.1:4173/lite-wiki.html` |

## 3. 当前界面结构

当前主界面是“三段式工作台”，但不是旧版文档里描述的“侧栏列表 + 页面信息面板”结构。

### 3.1 左侧侧栏

- 项目标识与应用标题。
- `新建条目` 按钮。
- `新建组件` 按钮。

当前侧栏没有以下能力：

- 搜索框
- 最近更新列表
- 全部条目列表
- 打开的页面标签列表
- 主题 / 语言切换控件

### 3.2 顶部工作区栏

- 左侧显示 `LiteWiki 文档系统 / 文档或组件 / 当前标题` 面包屑。
- 右侧只显示 `就绪 / 未保存` 状态 pill。

### 3.3 页面头部

- 实体图标。
- 当前模式说明：`新建条目`、`编辑条目`、`新建组件`、`编辑组件`。
- 可直接编辑的标题输入框。
- 紧跟标题后的操作按钮：`取消`、`删除`、`保存`。

### 3.4 主工作区

- 页面元信息 pills：实体类型、内容类型、实体路径、来源（系统种子 / 本地草稿）、字符数、脏状态。
- 左侧为 CodeMirror 编辑器。
- 右侧为实时预览面板。

当前编辑区头部只保留 `页面内容` eyebrow，预览区头部只保留 `产物预览` eyebrow，不再额外显示 `h2` 标题或更新时间文本。

## 4. 实体与工作区行为

### 4.1 实体类型

当前系统只有两类可编辑实体：

| 实体 | 路径 | 内容类型 |
|------|------|----------|
| 文档 | `doc:<id>` | `text/markdown`、`text/mdx` |
| 用户组件 | `@:/components/<id>` | `text/jsx`、`text/tsx` |

标题只作为显示属性，不参与实体的 canonical path。

### 4.2 工作区初始化

启动时会按以下顺序构造工作区：

1. 读取 `localStorage` 中键名为 `lite-wiki:entries:v4` 的本地草稿。
2. 读取构建时内嵌到 HTML 中的种子条目仓库。
3. 自动追加一篇系统生成的“运行时索引”文档。
4. 把本地草稿与缺失的系统种子合并。
5. 按 `updatedAt` 倒序选出最近两条实体作为初始打开项。

### 4.3 新建、打开、保存

| 功能 | 当前行为 |
|------|----------|
| 新建文档 | 新建 `document` 草稿，默认内容类型为 `text/mdx` |
| 新建组件 | 新建 `component` 草稿，默认内容类型为 `text/tsx` |
| 打开现有实体 | 通过实体路径切换当前编辑对象 |
| 保存实体 | 显式点击“保存”后写回 `localStorage`，并把编辑态重置为已保存状态 |
| 取消编辑 | 已存在实体恢复到最近一次保存内容；新建草稿则关闭当前草稿并回退到其他打开项 |
| 删除实体 | 仅对已存在实体生效，删除前弹出确认框 |

### 4.4 离开编辑器保护

- 当前实体有未保存修改时，切换到其他实体或从内部链接打开新实体前，会弹出确认框。
- 新建草稿的 `dirty` 状态恒为 `true`。
- 已存在实体会比较 `title`、`source`、`contentType` 三项来判断是否脏。

### 4.5 缺失文档引用

如果预览区或正文中的内部链接指向一个当前不存在的 `doc:<id>`：

- 系统会直接创建对应 `id` 的新文档草稿。
- 草稿标题初始值会被设置为该 `id`。

## 5. 编辑器与预览

### 5.1 编辑器能力

编辑器基于 CodeMirror 6 实现，当前具备：

- 自动换行
- 占位提示
- 暗色主题适配
- Markdown / MDX 中的 `doc:<id>` 自动补全
- `doc:<id>` hover 标题提示

语言扩展当前为：

| 内容类型 | 编辑器扩展 |
|----------|------------|
| `text/markdown` | Markdown 扩展 |
| `text/mdx` | Markdown 扩展 |
| `text/jsx` | 无额外语法扩展 |
| `text/tsx` | 无额外语法扩展 |

### 5.2 标题编辑

页面标题使用 Zag 的 `editable` 机器驱动，并保持“始终处于编辑态”的交互方式：

- 不需要先点“编辑”再进入输入态。
- 标题变化会立即同步到面包屑、元信息和预览工作区。

### 5.3 预览规则

| 实体类型 | 当前预览方式 |
|----------|--------------|
| Markdown 文档 | 通过 `@mdx-js/mdx` 以 `md` 格式编译，并启用 `remark-gfm` |
| MDX 文档 | 通过 `@mdx-js/mdx` 编译为程序模块 |
| JSX / TSX 组件 | 先经 `sucrase` 转译，再作为 ESM 模块执行 |

当前不支持 `text/html` 或 `text/plain` 作为实体内容类型。

### 5.4 受控导入与组件导入

MDX / JSX / TSX 预览时允许的模块导入范围非常明确：

- `#lite-wiki/mdx`
- `react`
- `react/jsx-runtime`
- `@:/components/<id>`

其中，`#lite-wiki/mdx` 暴露的受控组件当前包括：

| 组件 | 作用 |
|------|------|
| `Callout` | 信息提示块，支持 `info` / `success` / `warn` / `danger` |
| `StoryLink` | 显式打开指定 `doc:<id>` 的按钮 |
| `TwoColumns` | 双列内容容器 |

当前不支持：

- `#lite-wiki/docs/<title>` 这类按标题导入
- 其他任意裸模块导入
- 用户组件的命名导出

### 5.5 JSX / TSX 限制

组件源码当前要求：

- 必须显式包含 `export default`
- 不支持 `export default` 之外的其他 `export`
- 循环组件导入会直接报错

### 5.6 错误处理

预览具备统一的编译错误与运行时错误反馈：

- 会展示错误标题、错误消息、行列号、来源、源码摘录和提示。
- 如果之前已有一次可用预览，新的编译错误会尽量保留上一版稳定结果。
- 组件运行时错误会被错误边界捕获，并展示错误卡片。

## 6. 链接协议

### 6.1 内部文档链接

当前文档内部跳转只认 `doc:<id>` 协议，例如：

```md
[系统首页](doc:Home9XyZ)
[运行时说明](doc:RunTime1A#overview)
```

行为规则：

- `doc:<id>` 会在预览中被识别为内部文档链接。
- 已存在目标会直接打开。
- 不存在目标会创建对应草稿。
- `#fragment` 当前只解析不消费，主要作为路径组成的一部分保留。

### 6.2 外部链接

`https://`、`http://`、`mailto:`、`tel:` 等链接在预览中按外链处理，并在新标签页打开。

## 7. 数据来源与持久化

### 7.1 种子条目来源

当前仓库不再使用 `src/data/wiki.json`。种子条目来自 `entries/` 目录：

- `entries/.meta.json` 维护文档与组件元数据
- 同目录下的 `.md`、`.mdx`、`.jsx`、`.tsx` 文件保存源内容

构建阶段会读取该目录并把内容序列化进 HTML：

- `<script class="lite-wiki:entries-store" type="application/json">`

运行时再通过 `src/data/entries-store.ts` 读取。

### 7.2 本地持久化

当前持久化范围：

| 内容 | 是否持久化 | 方式 |
|------|------------|------|
| 文档与用户组件 | 是 | `localStorage` 中的 `lite-wiki:entries:v4` |
| 当前主题显示值 | 否 | 只依赖页面 `data-theme` |
| 当前语言选择 | 否 | 仅当前运行时内存状态 |

### 7.3 系统种子合并策略

- 如果本地草稿里已经存在某个系统实体路径，则保留本地记录。
- 如果本地草稿缺少某个系统种子路径，则重新补回系统种子。
- “运行时索引”文档始终在初始化时动态生成，再参与同样的缺失补回逻辑。

## 8. 技术架构

### 8.1 技术栈

| 类别 | 技术 |
|------|------|
| 运行时框架 | React 19 |
| 类型系统 | TypeScript 6 |
| 开发服务器 | Vite 8 |
| 生产打包 | Rolldown 1 |
| 标题可编辑交互 | `@zag-js/editable` + `@zag-js/react` |
| 基础按钮组件 | 项目内 `src/core/ui/components/Button.tsx` |
| 编辑器 | CodeMirror 6 |
| MDX 编译 | `@mdx-js/mdx` + `remark-gfm` |
| JSX / TSX 转译 | `sucrase` |
| 国际化 | `i18next` + `react-i18next` |
| CSS 处理 | `lightningcss` |

### 8.2 当前目录结构

```text
lite-wiki/
├── boot/
│   ├── boot.ts
│   ├── runtime-common.ts
│   └── runtime-module.ts
├── docs/
│   ├── LiteWiki功能规格.md
│   └── LiteWiki实体与状态模型草案.md
├── entries/
│   ├── .meta.json
│   ├── Button.jsx
│   ├── MDX 示例.mdx
│   ├── 写作说明.md
│   ├── 系统首页.md
│   └── 运行时说明.md
├── scripts/
│   ├── build.ts
│   ├── preview.ts
│   └── lib/
├── src/
│   ├── core/
│   ├── data/entries-store.ts
│   ├── dev-runtime.ts
│   ├── features/wiki/
│   ├── languages/
│   ├── lite-wiki.d.ts
│   ├── main.css
│   └── main.tsx
├── vite.config.ts
└── dist/
    └── lite-wiki.html
```

### 8.3 构建与装载方式

生产构建的大致流程：

1. 收集 `src/` 模块与资源组件。
2. 构建应用模块、运行时模块、第三方依赖模块。
3. 读取 `entries/` 下的种子条目。
4. 把组件仓库、依赖仓库、条目仓库和 boot 脚本一起内联进 `dist/lite-wiki.html`。

运行时通过以下脚本仓库启动：

- `lite-wiki:components-store`
- `lite-wiki:dependencies-store`
- `lite-wiki:entries-store`
- `lite-wiki:bootstrap`

### 8.4 可选标题配置

构建脚本会尝试读取 `src/config/site.json` 里的 `title` 作为 HTML `<title>`。当前仓库默认并没有这个文件，因此会回退到默认标题。

## 9. 当前限制

- 没有侧栏搜索、实体列表或打开页签 UI。
- 没有内容类型切换控件，虽然底层模型支持不同类型。
- 没有主题切换或语言切换 UI，也没有相应持久化。
- 没有 HTML / 纯文本实体类型。
- 没有导入 / 导出、版本历史、协作编辑。
- 只能同时编辑当前激活实体，`openEntityPaths` 目前不直接渲染为可见标签页。
- 内部文档跳转只支持 `doc:<id>`，不再支持按标题解析。
