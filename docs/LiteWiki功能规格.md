# LiteWiki 当前技术规格

## 1. 目标

LiteWiki 当前原型的目标是把 `src/` 下的代码与文本资源编译成一个可离线打开的单 HTML 文件。

当前实现验证的是这条链路：

1. `src/` 内业务代码和资源进入 LiteWiki 组件仓库。
2. LiteWiki 运行时模块单独编译并嵌入 HTML。
3. HTML 打开后，启动脚本在浏览器内恢复组件仓库，装配运行时 import map，然后加载 `$:/main.js`。

当前版本不支持插件系统，也不保留任何插件发现、激活、依赖声明或兼容层逻辑。

## 2. 非目标

- 不支持浏览器内编辑并写回当前 HTML 文件。
- 不支持图片、字体、WASM 等更复杂的资源管线。
- 不支持插件、插件清单、插件依赖或插件生命周期。
- 不把 `tsconfig.json` 的 `paths` 直接当成运行时虚拟文件系统规范。

## 3. 核心模型

### 3.1 LiteWiki 组件

LiteWiki 组件表示属于 wiki 内容空间的文件：

```ts
type LiteWikiComponent = {
  path: string
  type: string
  text: string
}
```

- `path` 以 `$:/` 开头。
- `type` 是运行时 MIME 类型。
- `text` 是文件文本内容；对 `ts` 来说是编译后的 JS。

### 3.2 运行时模块

LiteWiki 运行时模块不会进入组件仓库，而是进入独立模块仓库：

```ts
type LiteWikiDependencyStore = {
  modules: LiteWikiComponent[]
}
```

- 当前只承载 `@runtime/...` 命名空间下的 LiteWiki 运行时模块。
- 这些模块不属于 wiki 文件系统，因此不会暴露为 `$:/...` 组件。

### 3.3 HTML 内的两个仓库

最终 HTML 中会内嵌两个 JSON 脚本：

```html
<script class="lite-wiki:components-store" type="application/json">[...]</script>
<script class="lite-wiki:dependencies-store" type="application/json">{...}</script>
```

- `lite-wiki:components-store` 保存 `$:/...` 组件。
- `lite-wiki:dependencies-store` 保存 `@runtime/...` 模块。

## 4. 虚拟路径与命名空间

当前有两套路径空间：

- LiteWiki 组件路径：`$:/...`
- 运行时模块路径：`@runtime/...`

示例：

- `src/main.ts` -> `$:/main.js`
- `boot/runtime-module.ts` -> `@runtime/lite-wiki.js`

这两套命名空间是故意分开的：

- `$:/...` 表示 wiki 内部文件。
- `@runtime/...` 表示启动所需的内部运行时模块。

## 5. 构建流程

### 5.1 扫描输入

构建器会收集：

- `src/**/*.ts`
- `src/**/*.tsx`
- `src/**/*.json`
- `src/**/*.css`
- `src/**/*.txt`
- `boot/boot.ts`
- `boot/runtime-module.ts`

### 5.2 编译业务模块

业务代码通过 `rolldown` 编译为 ES Module，并统一重写内部相对导入，使其在最终 HTML 内部通过 `$:/...` 虚拟路径运行。

其中：

- `ts/tsx` 直接编译为 JS 模块组件。
- `json` 在源码里通过 `import ... with { type: 'json' }` 导入。
- `css` 在源码里通过 `import ... with { type: 'css' }` 导入，并由浏览器原生返回 `CSSStyleSheet`。

### 5.3 编译运行时模块

LiteWiki 运行时会单独编译到 `@runtime/...` 命名空间，用于向业务代码暴露 `#lite-wiki/runtime` API。

### 5.4 组装 HTML

最终 HTML 内包含：

1. 组件仓库
2. 运行时模块仓库
3. 启动脚本

`boot/boot.ts` 会以内联模块脚本形式直接进入 HTML，不作为组件保存。

## 6. 运行时行为

启动脚本会执行以下步骤：

1. 读取 `lite-wiki:components-store`，恢复 `$:/...` 组件数组。
2. 读取 `lite-wiki:dependencies-store`，恢复 `@runtime/...` 模块。
3. 为组件和运行时模块分别创建 `blob:` URL。
4. 组装浏览器原生 import map，并把 `#lite-wiki/runtime` 指向 `@runtime/lite-wiki.js`。
5. 把 `$:/main.js` 作为入口模块加载。

运行时暴露给业务代码的 LiteWiki API 只面向组件仓库：

```ts
type LiteWikiRuntime = {
  listComponents(): LiteWikiComponent[]
  getComponent(path: string): LiteWikiComponent | null
  getText(path: string): string | null
}
```

## 7. 当前验收标准

满足以下条件即可认为当前原型成立：

1. 执行 `pnpm build` 可以生成 `dist/lite-wiki.html`。
2. HTML 中存在 `lite-wiki:components-store` 与 `lite-wiki:dependencies-store` 两个脚本仓库。
3. 组件仓库中只包含 `$:/...` 组件。
4. 运行时模块仓库中只包含 `@runtime/...` 模块。
5. 页面打开后可以正常加载 `$:/main.js` 并通过 `#lite-wiki/runtime` 访问运行时 API。
