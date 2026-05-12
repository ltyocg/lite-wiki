# LiteWiki MVP 技术方案

## 1. 目标

LiteWiki 的目标是提供一个受 TiddlyWiki 启发的单 HTML 文档系统。  
本阶段只实现一个可运行的 MVP 微内核，验证下面这条最关键的技术链路：

1. 项目源码可以被编译为一个独立的 HTML 文件。
2. HTML 文件可以离线打开并启动应用入口模块。
3. HTML 文件内部可以携带只读资源，并在运行时按虚拟路径读取。

## 2. 非目标

当前 MVP 不解决以下问题：

- 不支持在浏览器内编辑并写回当前 HTML 文件。
- 不支持“打开后再另存为即可保留运行态修改”的能力。
- 不支持 npm 第三方包的裸模块导入，例如 `import x from 'lodash'`。
- 不支持复杂资源管线，例如图片、CSS 模块、WASM、代码分割。
- 不把 `tsconfig.json` 的 `paths` 直接作为运行时虚拟文件系统规范。
- 不强行支持 `tsx`；首版原型只保证 `ts` 模块链路可用。

## 3. 核心术语

### 3.1 源文件

位于 `src/` 目录下的业务源码，以及位于 `boot/` 目录下的引导源码。

### 3.2 组件

每个输入文件在构建后都会被转换为一个组件对象：

```ts
type LiteWikiComponent = {
  path: string
  type: string
  text: string
}
```

字段说明：

- `path`：LiteWiki 虚拟路径，以 `$:/` 开头。
- `type`：运行时 MIME 类型，例如 `application/javascript`、`application/json`。
- `text`：文件内容。对于 TypeScript 文件，这里保存编译后的 JavaScript 文本。

### 3.3 组件仓库

所有组件会被序列化为 JSON 数组，并嵌入到 HTML 中：

```html
<script class="lite-wiki-components-store" type="application/json">[...]</script>
```

### 3.4 虚拟路径

LiteWiki 在运行时使用统一的虚拟路径，不直接暴露真实磁盘路径。

示例：

- `src/main.ts` -> `$:/main.js`
- `src/util/add.ts` -> `$:/util/add.js`
- `src/content/welcome.txt` -> `$:/content/welcome.txt`
- `src/content/site.json` -> `$:/content/site.json`

虚拟路径规则由 LiteWiki 构建器定义，不依赖 `tsconfig.paths`。

## 4. MVP 输入范围

首版原型支持以下输入类型：

- `src/**/*.ts`
- `src/**/*.json`
- `src/**/*.css`
- `src/**/*.txt`
- `src/**/*.d.ts` 仅用于类型检查，不进入最终 HTML

其中：

- `ts` 文件会被编译为 `js`
- `css` 文件保持原文本内容，并以 CSS 模块方式在运行时导入
- `json`、`txt` 文件保持原文本内容

## 5. 构建流程

### 5.1 扫描输入文件

构建器递归扫描 `src/`，收集所有受支持的业务源文件。  
另外，构建器还会读取 `boot/boot.ts` 作为运行时引导脚本源码。

### 5.2 生成虚拟路径

每个源文件都映射到一个 LiteWiki 虚拟路径：

- `*.ts` -> 同路径、扩展名改为 `.js`
- `*.json` -> 路径不变
- `*.css` -> 路径不变
- `*.txt` -> 路径不变

最终统一加上 `$:/` 前缀。

### 5.3 编译 TypeScript

`ts` 文件使用 `rolldown` 编译为 ES Module JavaScript。

约束：

- 输出模块格式固定为 `ESNext`
- 不把整个应用压成单个 JS 文件
- 不生成 sourcemap

### 5.4 重写模块路径

这是 MVP 的关键步骤。

由于运行时代码会被加载为 `blob:` URL，模块内的相对路径导入不能直接依赖浏览器默认解析规则，因此构建器必须将模块导入统一重写为 LiteWiki 虚拟路径。

例如：

```ts
import add from './util/add.ts'
```

重写后变为：

```js
import add from "$:/util/add.js";
```

MVP 只支持以下模块引用形式：

- 相对路径导入：`./foo.ts`、`../bar`
- LiteWiki 虚拟路径导入：`$:/util/add.ts`、`$:/util/add.js`

以下形式在 MVP 中直接判定为构建错误：

- 裸模块导入：`react`、`lodash`
- 指向 `json`、`txt` 的 ESM 导入
- 无法解析到 `src/` 内部模块的导入

### 5.5 组装组件仓库

每个文件都被转换为组件对象：

```json
{
  "path": "$:/main.js",
  "type": "application/javascript",
  "text": "..."
}
```

所有组件组成数组后嵌入 HTML。

### 5.6 生成 HTML 外壳

构建输出为一个 HTML 文件，包含两部分：

1. 组件仓库脚本
2. 运行时启动脚本

其中：

- `src/` 中的文件会进入组件仓库
- `boot/boot.ts` 不进入组件仓库，而是会被编译后直接内联到最终 HTML 的启动脚本位置

HTML 结构如下：

```html
<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8">
  <title>LiteWiki MVP</title>
</head>
<body>
  <script class="lite-wiki-components-store" type="application/json">[...]</script>
  <script type="module">
    // 由 boot/boot.ts 编译后内联得到的启动脚本
  </script>
</body>
</html>
```

## 6. 运行时设计

HTML 打开后，`boot/boot.ts` 编译得到的启动脚本执行以下步骤：

### 6.1 读取组件仓库

从 `.lite-wiki-components-store` 中读取 JSON，并建立内存索引。

### 6.2 暴露 LiteWiki 只读 API

运行时向 `window` 暴露一个最小只读接口：

```ts
interface LiteWikiRuntime {
  listComponents(): LiteWikiComponent[]
  getComponent(path: string): LiteWikiComponent | null
  getText(path: string): string | null
}
```

用途：

- JS 入口模块可读取 `json`、`txt` 资源
- `txt` 资源通过 `window.LiteWiki.getText()` 读取
- `css` 资源通过 `import sheet from '$:/foo.css' with { type: 'css' }` 读取
- `json` 资源通过 `import siteInfo from '$:/content/site.json' with { type: 'json' }` 读取

### 6.3 为 JS 组件建立 import map

所有 `application/javascript` 组件都会被转换为 `Blob URL`，并放入 `import map`：

```js
{
  imports: {
    "$:/main.js": "blob:...",
    "$:/util/add.js": "blob:..."
  }
}
```

### 6.4 启动入口模块

运行时查找 `$:/main.js` 对应的 `Blob URL`，并通过 `<script type="module">` 启动它。

如果入口不存在，页面直接报错。

## 7. 浏览器要求

MVP 依赖以下浏览器能力：

- ES Module
- Import Map
- `Blob`
- `URL.createObjectURL`

因此目标环境是现代 Chromium 浏览器，其他浏览器兼容性后续再评估。

## 8. 原型目录约定

原型阶段推荐使用如下目录结构：

```text
boot/
  boot.ts
src/
  main.ts
  util/
    add.ts
  content/
    welcome.txt
    site.json
scripts/
  build.ts
dist/
  lite-wiki.html
```

## 9. MVP 验收标准

满足以下条件即可认为 MVP 原型成立：

1. 执行 `pnpm build` 可以生成 `dist/lite-wiki.html`。
2. 打开该 HTML 后，`$:/main.js` 能成功执行。
3. `main.ts` 可以通过 `window.LiteWiki.getText()` 读取文本资源，并通过 `import ... with { type: 'json' }` 读取 JSON 资源。
4. 源码中的相对模块导入在构建后可以被正确重写并运行。
5. 构建结果不依赖外部服务器和额外文件。

## 10. 后续迭代建议

MVP 跑通后，下一阶段建议按下面顺序推进：

1. 支持 `tsx` 与可配置 JSX 运行时。
2. 支持更多资源类型，例如 `md`、`html`、`css`、图片。
3. 提供更正式的模块解析规则与别名配置。
4. 设计页面内编辑模型和保存策略。
5. 评估是否需要增量更新、组件索引和压缩策略。
