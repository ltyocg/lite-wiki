# LiteWiki 当前技术规格

## 1. 目标

LiteWiki 当前原型的目标是把 `src/` 下的代码、资源、插件和运行时依赖一起编译成一个可离线打开的单 HTML 文件。

当前实现验证的是这条链路：

1. `src/` 内业务代码和资源会进入 LiteWiki 组件仓库。
2. 插件声明的运行时依赖会被单独编译并嵌入 HTML。
3. HTML 打开后，启动脚本会在浏览器内组装 import map，然后加载 `$:/main.js` 与插件入口。

## 2. 非目标

- 不支持浏览器内编辑并写回当前 HTML 文件。
- 不支持图片、字体、WASM 等更复杂的资源管线。
- 不支持任意 npm 包的自动发现；依赖仍需由插件清单显式声明。
- 不把 `tsconfig.json` 的 `paths` 直接当成运行时虚拟文件系统规范。

## 3. 核心模型

### 3.1 LiteWiki 组件

LiteWiki 组件表示真正属于 wiki 内容空间的文件：

```ts
type LiteWikiComponent = {
  path: string
  type: string
  text: string
}
```

- `path` 以 `$:/` 开头。
- `type` 是运行时 MIME 类型。
- `text` 是文件文本内容；对 `ts` / `tsx` 来说是编译后的 JS。

### 3.2 依赖模块

插件声明的运行时依赖不会进入组件仓库，而是进入独立的依赖仓库：

```ts
type LiteWikiDependencyModule = {
  path: string
  type: string
  text: string
}
```

- `path` 以 `@vendor/` 开头。
- 这些模块不属于 wiki 文件系统，因此不会暴露为 `$:/...` 组件。

### 3.3 HTML 内的两个仓库

最终 HTML 中会内嵌两个 JSON 脚本：

```html
<script class="lite-wiki-components-store" type="application/json">[...]</script>
<script class="lite-wiki-dependencies-store" type="application/json">{...}</script>
```

- `lite-wiki-components-store` 只保存 `$:/...` 组件。
- `lite-wiki-dependencies-store` 保存 `@vendor/...` 依赖模块以及依赖 import map。

### 3.4 插件清单中的依赖声明

插件通过 `runtimeDependencies` 显式声明自己需要哪些裸模块：

```json
{
  "id": "lite-wiki-react",
  "entry": "$:/plugins/lite-wiki-react/index.js",
  "runtimeDependencies": ["react", "react/jsx-runtime", "react-dom/client"]
}
```

- `dependsOn` 表示插件对插件的依赖关系。
- `runtimeDependencies` 表示插件代码里允许解析的裸模块。

## 4. 虚拟路径与命名空间

当前有两套路径空间：

- LiteWiki 组件路径：`$:/...`
- 依赖模块路径：`@vendor/...`

示例：

- `src/main.ts` -> `$:/main.js`
- `src/plugins/lite-wiki-react/index.tsx` -> `$:/plugins/lite-wiki-react/index.js`
- 共享 React facade -> `@vendor/packages/react-xxxxxxxx.js`
- 依赖共享 chunk -> `@vendor/chunks/...`

这两套命名空间是故意分开的：

- `$:/...` 表示 wiki 内部文件。
- `@vendor/...` 表示仅用于模块解析的外部依赖产物。

## 5. 构建流程

### 5.1 扫描输入

构建器会收集：

- `src/**/*.ts`
- `src/**/*.tsx`
- `src/**/*.json`
- `src/**/*.css`
- `src/**/*.txt`
- `boot/boot.ts`
- `src/plugins/*/plugin.json`

### 5.2 编译业务模块

业务代码通过 `rolldown` 编译为 ES Module，并统一重写内部相对导入，使其在最终 HTML 内部通过 `$:/...` 虚拟路径运行。

### 5.3 生成依赖构建计划

构建器会读取每个插件清单中的 `runtimeDependencies`，然后：

1. 从该插件目录出发解析每个裸模块 specifier。
2. 用 `specifier + resolvedPath` 作为去重键。
3. 为每个唯一依赖生成一个独立 facade 入口。

这样带来的效果是：

- 同一依赖、同一解析结果只会进 HTML 一次。
- 不同插件如果解析到不同版本，可以同时存在。

### 5.4 编译依赖模块

依赖产物会单独编译到 `@vendor/...` 命名空间。

这些产物包括：

- facade entry，例如 `@vendor/packages/react-xxxxxxxx.js`
- 共享 chunk，例如 `@vendor/chunks/...`

### 5.5 生成依赖 import map

依赖 import map 目前主要使用 `scopes`：

- 对插件模块作用域，暴露它声明的裸模块别名。
- 对依赖模块自身作用域，暴露它们内部引用的 `@vendor/chunks/...` 私有模块。

这意味着：

- 裸模块如 `react` 不会全局对所有模块可见。
- 私有 chunk 只会对真正依赖它们的模块可见。

### 5.6 组装 HTML

最终 HTML 内包含：

1. 组件仓库
2. 依赖仓库
3. 启动脚本

`boot/boot.ts` 会以内联模块脚本形式直接进入 HTML，不作为组件保存。

## 6. 运行时行为

启动脚本会执行以下步骤：

1. 读取 `lite-wiki-components-store`，恢复 `$:/...` 组件数组。
2. 读取 `lite-wiki-dependencies-store`，恢复 `@vendor/...` 模块和依赖 import map。
3. 为组件和依赖模块分别创建 `blob:` URL。
4. 组装浏览器原生 import map。
5. 把 `$:/main.js` 作为入口模块加载。
6. 发现并激活 `plugin.json` 中声明的启动插件。

运行时暴露给插件的 LiteWiki API 仍然只面向组件仓库，不会把依赖模块视为普通 wiki 组件。

## 7. 设计结果

当前设计解决了之前 `$:/_deps/...` 模型的两个核心问题：

1. 依赖不再混入 LiteWiki 组件仓库。
2. 相同依赖可以共享，不同解析结果也可以并存。

边界仍然存在：

- 是否能真正拿到“不同版本”，取决于不同插件目录是否能解析到不同的包版本。
- 目前仍需插件手工声明 `runtimeDependencies`，不会从源码自动反推。

## 8. 当前验收标准

满足以下条件即可认为当前原型成立：

1. 执行 `pnpm build` 可以生成 `dist/lite-wiki.html`。
2. HTML 中存在 `lite-wiki-components-store` 与 `lite-wiki-dependencies-store` 两个脚本仓库。
3. 组件仓库中不再包含依赖模块。
4. 插件可以通过 `runtimeDependencies` 使用 `react`、`react/jsx-runtime`、`react-dom/client`。
5. 相同解析结果的依赖在最终 HTML 中只会保留一份产物。
6. 依赖内部共享 chunk 通过 `importmap.scopes` 受限暴露。
