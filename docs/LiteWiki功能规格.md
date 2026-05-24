# LiteWiki 功能规格文档

## 1. 项目概述

LiteWiki 是一个**单文件 Wiki/文档系统**，灵感源自 TiddlyWiki5。所有应用代码、文档数据、编辑器、预览引擎以及 Tailwind CSS 运行时均打包至一个独立的 `lite-wiki.html` 文件中，无需服务器即可在浏览器中直接运行。用户编辑的文档内容通过
`localStorage` 在本地持久化。

### 1.1 核心理念

- **自包含**：单个 HTML 文件即完整的 Wiki 系统
- **离线可用**：所有编译与渲染均在浏览器内完成
- **实时预览**：编辑内容即时编译并呈现
- **多格式支持**：Markdown、MDX、JSX、HTML、纯文本

### 1.2 运行形态

| 形态   | 入口           | 说明                                 |
|------|--------------|------------------------------------|
| 开发模式 | `pnpm dev`   | Vite 开发服务器，支持 HMR、自动重载、错误覆盖层       |
| 生产构建 | `pnpm build` | 输出 `dist/lite-wiki.html`，可直接用浏览器打开 |

---

## 2. 功能列表

### 2.1 文档管理（CRUD）

| 功能    | 说明                         |
|-------|----------------------------|
| 创建文档  | 点击"新建条目"按钮，填写标题和内容         |
| 阅读文档  | 左侧边栏展示文档列表，点击即可查看          |
| 编辑文档  | 在 CodeMirror 编辑器中修改内容，实时预览 |
| 删除文档  | 点击"删除"按钮确认后移除文档            |
| 搜索文档  | 顶部搜索框支持按标题实时过滤             |
| 标题唯一性 | 重名时自动追加数字后缀                |

### 2.2 多内容类型

| 内容类型     | Content-Type    | 说明                             |
|----------|-----------------|--------------------------------|
| Markdown | `text/markdown` | 支持 GFM 扩展语法（表格、任务列表、删除线等）      |
| MDX      | `text/mdx`      | JSX + Markdown 混写，可使用表达式和组件    |
| JSX      | `text/jsx`      | 完整 React 组件，需 `export default` |
| HTML     | `text/html`     | 在沙盒 iframe 中独立渲染               |
| 纯文本      | `text/plain`    | 无格式纯文本显示                       |

### 2.3 浏览器内实时编译

- **Markdown/MDX**：通过 `@mdx-js/mdx`（WebAssembly）编译为 ESM 模块
- **JSX**：通过 `sucrase` 在浏览器内转译为 JavaScript
- **HTML**：在沙盒 `<iframe>` 中渲染，隔离样式与脚本
- **纯文本**：直接展示，无需编译

### 2.4 内置编辑器

- 基于 **CodeMirror 6**，支持：
    - 根据内容类型自动切换语法高亮（Markdown / JSX / HTML）
    - 代码补全与提示
    - 暗色 / 亮色主题跟随系统或手动切换
    - 按内容类型变化的 placeholder 提示文本

### 2.5 实时预览

- 编辑器与预览窗并排显示
- 内容变更后增量编译并即时刷新预览
- 编译错误在预览区展示友好提示
- 编译失败时保留上一次有效渲染内容

### 2.6 内联组件（MDX/JSX 可用）

| 组件           | 说明                                           |
|--------------|----------------------------------------------|
| `Callout`    | 彩色告示框，支持 info / success / warn / danger 四种色调 |
| `StoryLink`  | 显式的文档内部链接按钮                                  |
| `TwoColumns` | 双列网格布局容器                                     |

### 2.7 跨文档引用

- MDX/JSX 文档可通过 `#lite-wiki/docs/<标题>` 路径导入其他文档
- 导入链路递归解析，自动处理循环依赖

### 2.8 主题系统

- 支持**亮色**、**暗色**、**跟随系统**三种模式
- 通过 `<html data-theme="">` 属性控制，不依赖 localStorage

### 2.9 国际化（i18n）

| 语言          | 说明            |
|-------------|---------------|
| 简体中文（zh-CN） | 默认语言，fallback |
| 英文（en）      | 切换后所有 UI 文案变更 |

- 基于 `i18next` + `react-i18next`
- 自动检测顺序：localStorage 偏好 → 浏览器语言 → 默认 fallback
- 语言通过 `<html lang="">` 属性控制，不依赖 localStorage

### 2.10 Tailwind CSS 运行时

- 将 `@tailwindcss/browser` 打包至产物
- 在浏览器内实时编译 Tailwind utility class
- 支持 `@custom-variant dark` 暗色模式变体
- 自定义品牌色、字体族等主题变量

### 2.11 预置文档

系统内置 7 篇预置文档，作为功能演示和写作指南：

- 系统首页
- 写作说明
- MDX 示例
- Button 组件
- JSX 示例
- JSX 导入示例
- 运行时说明

---

## 3. 系统架构

### 3.1 技术栈

| 类别      | 技术                              |
|---------|---------------------------------|
| 运行时框架   | React 19（React Compiler 启用）     |
| 类型系统    | TypeScript 6.0（严格模式）            |
| 开发服务器   | Vite 8.0                        |
| 生产构建    | Rolldown 1.0                    |
| 样式引擎    | Tailwind CSS v4（浏览器运行时编译）       |
| 编辑器     | CodeMirror 6                    |
| MDX 编译器 | `@mdx-js/mdx` v3 + `remark-gfm` |
| JSX 转译  | `sucrase`                       |
| 国际化     | `i18next` + `react-i18next`     |
| CSS 打包  | `lightningcss`                  |

### 3.2 目录结构

```
lite-wiki/
├── boot/                          # 自举层（bootstrap）
│   ├── boot.ts                    # 产物中的入口脚本
│   ├── runtime-common.ts          # 共享运行时类型
│   └── runtime-module.ts          # 自举后加载的运行时模块
│
├── scripts/                       # 构建与开发脚本
│   ├── build.ts                   # 生产构建入口
│   ├── dev.ts                     # 自定义开发服务器
│   ├── preview.mjs                # 静态预览服务器
│   └── lib/
│       ├── build-lite-wiki.ts     # 构建编排
│       ├── code-artifacts.ts      # JS 产物打包
│       ├── collect.ts             # 资源收集
│       ├── dependencies.ts        # 第三方依赖分析
│       ├── html.ts                # 最终 HTML 生成
│       ├── resources.ts           # CSS/JSON 资源处理
│       └── rolldown-plugin.ts     # Rolldown 自定义插件
│
├── src/                           # 应用源码
│   ├── main.tsx                   # React 应用入口
│   ├── config/
│   │   └── site.json              # 站点配置
│   ├── data/
│   │   └── wiki.json              # 预置文档种子数据
│   ├── core/                      # 核心基础设施
│   │   ├── i18n.ts                # i18next 初始化
│   │   ├── code-editor.tsx        # CodeMirror 封装
│   │   ├── mdx-renderer.tsx       # 实时预览组件
│   │   ├── mdx-components.tsx     # 内联受控组件
│   │   ├── document-module-runtime.tsx  # 浏览器内编译
│   │   ├── runtime-jsx.ts         # sucrase 封装
│   │   ├── tailwind-runtime.ts    # Tailwind 运行时注入
│   │   └── ui/
│   │       ├── layout.tsx         # 主布局
│   │       └── hooks/
│   │           └── useColorScheme.ts  # 主题管理
│   ├── features/wiki/             # Wiki 功能模块
│   │   ├── types.ts
│   │   ├── lib/
│   │   │   ├── wiki-content.ts    # 内容类型映射
│   │   │   └── wiki-storage.ts    # 存储与初始化
│   │   └── components/
│   │       └── DocumentRenderer.tsx
│   ├── languages/                 # i18n 资源
│   │   ├── zh-CN.ts
│   │   └── en.ts
│   └── styles/
│       └── tailwind.css           # Tailwind 主题配置
│
├── public/                        # 静态资源
├── index.html                     # Vite 开发入口
└── dist/
    └── lite-wiki.html             # 最终单文件产物
```

### 3.3 路径别名

| 别名                   | 解析目标                                                      |
|----------------------|-----------------------------------------------------------|
| `#lite-wiki/runtime` | 开发环境 → `src/dev-runtime.ts`；构建 → `boot/runtime-module.ts` |
| `$:/*`               | `src/*`                                                   |

### 3.4 页面布局

```
┌──────────────────────────────────────────────────────┐
│  Header: 项目标题                                     │
├────────────┬─────────────────────────────────────────┤
│ 左侧边栏    │  中央编辑区                              │
│            │                                          │
│ [新建条目] │  标题输入框                               │
│            │  内容类型选择器                           │
│  搜索框    │  [保存] [取消] [删除]                     │
│            │                                          │
│  文档列表  ├──────────────┬──────────────────────────┤
│            │  CodeMirror  │  实时预览                 │
│            │  编辑器      │  (编译后的文档渲染)        │
│            │              │                          │
│            │              │                          │
└────────────┴──────────────┴──────────────────────────┘
```

### 3.5 数据流

```
用户操作 → React State 变更 → 编辑器/预览更新
                              │
                              ▼
                     localStorage 持久化
                              
pre-wiki.json（预置文档） ────→ workspace ────→ 合并文档列表
用户文档（localStorage）  ────→
```

---

## 4. 配置

### 4.1 站点配置（`src/config/site.json`）

```json
{
  "title": "LiteWiki 文档系统",
  "storageKey": "lite-wiki:entries:v2"
}
```

| 字段           | 说明                |
|--------------|-------------------|
| `title`      | 页面标题和浏览器标签标题      |
| `storageKey` | localStorage 存储键名 |

### 4.2 环境变量

| 变量     | 默认值         | 说明         |
|--------|-------------|------------|
| `HOST` | `127.0.0.1` | 开发服务器绑定地址  |
| `PORT` | `4173`      | 开发/预览服务器端口 |

### 4.3 预置文档（`src/data/wiki.json`）

文档对象结构：

```typescript
interface WikiDocument {
  title: string;           // 文档标题
  contentType: string;     // 内容类型（text/markdown 等）
  text: string;            // 文档内容
  createdAt: string;       // 创建时间（ISO 8601）
  updatedAt: string;       // 更新时间（ISO 8601）
  system?: boolean;        // 是否系统预置文档
}
```

### 4.4 Tailwind 主题变量（`src/styles/tailwind.css`）

| 变量                       | 说明        |
|--------------------------|-----------|
| `--font-sans`            | 系统 UI 字体栈 |
| `--font-serif`           | 正文衬线字体栈   |
| `--font-mono`            | 等宽字体栈     |
| `--color-wiki-brand-500` | 品牌主色（默认）  |
| `--color-wiki-brand-600` | 品牌主色（深度）  |

---

## 5. 构建流程

### 5.1 开发模式

```
pnpm dev
```

1. 启动 Vite 开发服务器（HMR 支持）
2. 同时启动自定义开发服务器（文件监听 + SSE 实时重载）
3. 监听 `src/`、`boot/`、`scripts/` 目录变更
4. 构建错误时显示错误覆盖层

### 5.2 生产构建

```
pnpm build
```

1. `tsc` 类型检查
2. 收集源文件与第三方依赖
3. Rolldown 打包 JS 产物（含 React Compiler 优化）
4. `lightningcss` 处理 CSS 资源
5. 生成自解压式 `lite-wiki.html`：
    - 内联所有 JS/CSS/JSON 资源
    - 注入 import map 映射虚拟路径到 Blob URL
    - 自举脚本自动创建模块入口

### 5.3 预览

```
pnpm preview
```

启动静态文件服务器，用于预览 `dist/lite-wiki.html`。

---

## 6. 浏览器兼容性

- 依赖 `Blob`、`URL.createObjectURL`、`import()` 动态导入（ES Modules）
- 依赖 `localStorage` 进行数据持久化
- 需支持 WebAssembly（`@mdx-js/mdx` 编译）
- 需支持 Constructable Stylesheets 或 fallback

---

## 7. 数据持久化

| 存储内容 | 存储方式 | Key |
|------|------|------|
| 文档数据 | localStorage | `lite-wiki:entries:v2` |
| 主题偏好 | `<html data-theme="">` 属性 | — |
| 语言偏好 | `<html lang="">` 属性 | — |

- 首次访问时，预置文档（`wiki.json`）自动合并到用户工作区
- 用户创建的文档不会被预置文档覆盖
- 清除浏览器数据会丢失所有用户文档

---

## 8. 限制与未来规划

### 8.1 当前限制

- 无内置导出/导入功能（可通过 localStorage 手动迁移）
- 无版本历史/撤销功能
- 无多用户协作
- 无服务端存储，所有数据仅存于浏览器
- 无传统路由，所有导航基于状态切换
- 仅支持单个文档编辑（不支持同时打开多个编辑标签）

### 8.2 可扩展方向

- 支持从文件导入/导出文档
- 增加文档标签/分类系统
- 支持图片附件（Base64 内联）
- 增加 HTML 产物中数据的自修改能力（保存到 HTML 自身）
- 移动端适配优化
