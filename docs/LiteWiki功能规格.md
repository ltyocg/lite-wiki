# LiteWiki 当前技术规格

## 1. 目标

LiteWiki 的目标是提供一个受 TiddlyWiki 启发的单 HTML 文档系统。  
当前仓库已经实现一个可运行的只读原型，验证下面这条核心链路：

1. `src/` 下的业务源码可以被编译为一个独立的 HTML 文件。
2. HTML 文件可以离线打开，并通过 import map 启动入口模块。
3. HTML 文件内部可以携带只读资源和受控依赖模块，并在运行时按虚拟路径读取。

## 2. 非目标

当前实现仍然不解决以下问题：

- 不支持在浏览器内编辑并写回当前 HTML 文件。
- 不支持“打开后再另存为即可保留运行态修改”的能力。
- 不支持任意 npm 第三方包的裸模块导入，例如 `lodash`、`dayjs`。
- 不支持图片、WASM、字体等更复杂的资源管线。
- 不把 `tsconfig.json` 的 `paths` 直接作为运行时虚拟文件系统规范。
- 不提供通用的 vendor 自动发现机制；当前只内建了少量受控依赖别名。

## 3. 核心术语

### 3.1 源文件

位于 `src/` 目录下的业务源码与资源文件，以及位于 `boot/boot.ts` 的引导源码。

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
- `type`：运行时 MIME 类型，例如 `application/javascript`、`application/json`、`text/css`。
- `text`：文件内容。对于 `ts` / `tsx` 文件，这里保存编译后的 JavaScript 文本。

### 3.3 组件仓库

所有组件会被序列化为 JSON 数组，并嵌入到 HTML 中：

```html
<script class="lite-wiki-components-store" type="application/json">[...]</script>
```

### 3.4 import map 组件

受控裸模块的别名映射不会以独立脚本写入 HTML，而是作为一个普通组件放进组件仓库：

```json
{
  "path": "$:/_deps/importmap.json",
  "type": "application/json",
  "text": "{\"react\":\"$:/_deps/react.js\",\"react/jsx-runtime\":\"$:/_deps/react/jsx-runtime.js\",\"react-dom/client\":\"$:/_deps/react-dom/client.js\"}"
}
```

当前内建别名包括：

- `react`
- `react/jsx-runtime`
- `react-dom/client`

### 3.5 虚拟路径

LiteWiki 在运行时使用统一的虚拟路径，不直接暴露真实磁盘路径。

示例：

- `src/main.tsx` -> `$:/main.js`
- `src/util/add.ts` -> `$:/util/add.js`
- `src/content/welcome.txt` -> `$:/content/welcome.txt`
- `src/content/site.json` -> `$:/content/site.json`
- `react` vendor -> `$:/_deps/react.js`
- React 共享 chunk -> `$:/_deps/chunks/...`

虚拟路径规则由构建器定义，不依赖 `tsconfig.paths`。

## 4. 输入范围

当前原型支持以下业务输入：

- `src/**/*.ts`
- `src/**/*.tsx`
- `src/**/*.json`
- `src/**/*.css`
- `src/**/*.txt`
- `src/**/*.d.ts` 仅用于类型检查，不进入最终 HTML

其中：

- `ts` / `tsx` 文件会被编译为 `js`
- `css` 文件保持原文本内容，并以 CSS Module Script 方式在运行时导入
- `json` 文件保持原文本内容，并以 JSON Module 方式在运行时导入
- `txt` 文件保持原文本内容，通过 LiteWiki 运行时 API 读取

引导入口固定为：

- `boot/boot.ts`

## 5. 构建流程

### 5.1 扫描输入文件

构建器递归扫描 `src/`，收集：

- 代码模块：`.ts`、`.tsx`
- 资源文件：`.json`、`.css`、`.txt`

另外，构建器还会读取 `boot/boot.ts` 作为运行时引导脚本源码。

### 5.2 生成虚拟路径

每个源文件都映射到 LiteWiki 虚拟路径：

- `*.ts` -> 同路径、扩展名改为 `.js`
- `*.tsx` -> 同路径、扩展名改为 `.js`
- `*.json` -> 路径不变
- `*.css` -> 路径不变
- `*.txt` -> 路径不变

最终统一加上 `$:/` 前缀。

### 5.3 编译业务模块

业务模块通过 `rolldown` 编译为 ES Module JavaScript。

当前构建参数的关键点：

- 输出模块格式固定为 `es`
- 不写磁盘产物，直接从内存输出组装 HTML
- 开启压缩 `minify: true`
- 固定 `process.env.NODE_ENV = 'production'`
- 保留每个输出块的 `//# sourceURL=...` 注释

### 5.4 编译受控依赖模块

为了让业务源码可以直接写：

```ts
import {StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
```

构建器会单独编译一组受控依赖 facade，并把它们放到 `$:/_deps/...` 命名空间下。

当前这些 facade 源文件是预先放在 `scripts/vendor/` 下的，并不是在编译过程中按裸模块导入自动发现、自动生成。

当前只内建以下依赖：

- `react`
- `react/jsx-runtime`
- `react-dom/client`

这一步的目标不是支持任意 npm 包，而是为当前 React/TSX 原型提供稳定的 import map 入口。

### 5.5 重写模块路径

由于运行时代码最终通过 `blob:` URL 加载，相对路径导入不能直接依赖浏览器默认解析规则，因此构建器会把模块导入统一重写为 LiteWiki 虚拟路径。

例如：

```ts
import add from './util/add.ts'
```

重写后变为：

```js
import add from "$:/util/add.js";
```

当前支持以下模块引用形式：

- 相对路径导入：`./foo.ts`、`./foo.tsx`、`../bar`
- LiteWiki 虚拟路径导入：`$:/util/add.ts`、`$:/util/add.tsx`、`$:/util/add.js`
- 受控裸模块导入：`react`、`react/jsx-runtime`、`react-dom/client`
- 资源模块导入：
  - `import sheet from '$:/foo.css' with { type: 'css' }`
  - `import data from '$:/foo.json' with { type: 'json' }`

当前不支持：

- 任意裸模块导入，例如 `lodash`
- 指向 `txt` 的 ESM 导入
- 无法解析到 `src/` 内部模块的相对导入

### 5.6 组装组件仓库

每个输出模块和资源文件都会转换为组件对象，例如：

```json
{
  "path": "$:/main.js",
  "type": "application/javascript",
  "text": "..."
}
```

注意：

- 业务代码输出可能包含内部共享 chunk，例如 `$:/_chunks/...`
- 受控依赖输出可能包含共享 chunk，例如 `$:/_deps/chunks/...`
- import map 别名数据会额外生成一个 JSON 组件，路径固定为 `$:/_deps/importmap.json`

它们都会作为普通组件一并嵌入 HTML。

### 5.7 生成 HTML 外壳

构建输出为一个 HTML 文件，包含两部分嵌入内容：

1. 组件仓库脚本
2. 运行时启动脚本

其中：

- `src/` 中的代码与资源会进入组件仓库
- React 受控依赖也会进入组件仓库
- import map 别名数据也会以 `$:/_deps/importmap.json` 组件形式进入组件仓库
- `boot/boot.ts` 不进入组件仓库，而是编译后直接内联到 HTML

HTML 结构如下：

```html
<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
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

### 6.1 读取组件仓库并解析 import map 组件

运行时会读取 `.lite-wiki-components-store`，解析出组件数组，然后在数组中查找：

- `$:/_deps/importmap.json`

该组件的 `text` 字段会被解析为：

- `specifier -> virtual path` 别名映射

### 6.2 为组件创建 Blob URL

运行时会为以下类型的组件创建 `Blob URL`：

- `application/javascript`
- `application/json`
- `text/css`

并放入 `imports` 映射表中。

### 6.3 注入 LiteWiki 运行时模块

运行时会额外生成一个内存模块，并映射到特殊模块名 `#lite-wiki`。

业务源码通过：

```ts
import LiteWiki from '#lite-wiki'
```

使用下面这个只读接口：

```ts
interface LiteWikiRuntime {
  listComponents(): LiteWikiComponent[]
  getComponent(path: string): LiteWikiComponent | null
  getText(path: string): string | null
}
```

注意：当前实现并不会把 `LiteWiki` 挂到 `window` 上。

### 6.4 建立 import map

运行时生成的 import map 同时包含三部分来源：

1. `virtual path -> blob URL`
2. `"$:/_deps/importmap.json"` 中解析出的 `bare specifier -> virtual path`
3. 基于第 2 步换算得到的 `bare specifier -> blob URL`

示例：

```js
{
  imports: {
    "$:/main.js": "blob:...",
    "$:/util/add.js": "blob:...",
    "$:/_deps/react.js": "blob:...",
    "$:/_deps/importmap.json": "blob:...",
    "react": "blob:...",
    "react-dom/client": "blob:...",
    "#lite-wiki": "blob:..."
  }
}
```

### 6.5 启动入口模块

运行时固定查找 `$:/main.js`，并通过 `<script type="module" src="...">` 启动它。

如果入口不存在，页面直接报错。

## 7. 当前源码写法约定

当前业务入口示例已经是 React + TSX：

```tsx
import LiteWiki from '#lite-wiki'
import appStyles from '$:/content/app.css' with {type: 'css'}
import siteInfo from '$:/content/site.json' with {type: 'json'}
import {StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
```

推荐约定：

- 文本资源通过 `LiteWiki.getText()` 读取
- `json` 资源使用 `with { type: 'json' }`
- `css` 资源使用 `with { type: 'css' }`
- React JSX 由 TypeScript 的 `react-jsx` 运行时编译

## 8. 浏览器要求

当前原型依赖以下浏览器能力：

- ES Module
- Import Map
- Import Attributes
- JSON Module
- CSS Module Script
- `Blob`
- `URL.createObjectURL`

因此目标环境是现代 Chromium 浏览器，其他浏览器兼容性后续再评估。

## 9. 原型目录约定

当前推荐目录结构如下：

```text
boot/
  boot.ts
src/
  main.tsx
  util/
    add.ts
  content/
    app.css
    site.json
    welcome.txt
scripts/
  build.ts
  lib/
  vendor/
dist/
  lite-wiki.html
```

## 10. 当前验收标准

满足以下条件即可认为当前原型成立：

1. 执行 `pnpm build` 可以生成 `dist/lite-wiki.html`。
2. 打开该 HTML 后，`$:/main.js` 能成功执行。
3. `main.tsx` 可以通过 `import LiteWiki from '#lite-wiki'` 读取文本资源。
4. `main.tsx` 可以通过 `import ... with { type: 'json' }` 与 `import ... with { type: 'css' }` 读取资源。
5. `main.tsx` 可以直接使用 `react`、`react-dom/client`、`react/jsx-runtime` 这组受控裸模块导入。
6. 源码中的相对模块导入在构建后可以被正确重写并运行。
7. 构建结果不依赖外部服务器和额外文件。
8. React 裸模块别名来自组件仓库内的 `$:/_deps/importmap.json`，而不是独立 HTML 脚本。

## 11. 后续迭代建议

建议按下面顺序推进：

1. 把受控依赖 facade 从磁盘文件改成构建期自动生成。
2. 扩展更多资源类型，例如 `md`、`html`、图片。
3. 提供更正式的外部依赖白名单与 vendor 配置机制。
4. 设计页面内编辑模型和保存策略。
5. 评估是否需要组件索引、压缩策略细化和增量更新。
