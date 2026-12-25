# 模块运行时

[`@lite-wiki/runtime`](../../packages/runtime/src/index.ts) 接收最小模块资源记录和别名，不解释 HTML、快照或 Bundle。Core 的资源读写和持久化规则分别见[资源 Store](resource-store.md)与 [HTML 产物](html-artifact.md)。

[`@lite-wiki/runtime/contracts`](../../packages/runtime/src/bridge.ts) 只提供资源契约、常量和纯函数。导入 Runtime 或声明 `defineSharedKey` 不安装全局状态。[桥接](../../packages/runtime/src/global.ts)在首次调用 `getRuntimeApi()`、`getSharedSingletons()` 或内部入口 `@lite-wiki/runtime/initialization` 的 `getRuntimeInitializationApi()` 时发布，同一 JavaScript realm 的不同模块副本复用同一组 API。

## 模块目录与作用域

`ModuleResource` 只包含 `id`、`content.mimeType` 和 `content.data`。`createRecordCatalogFrom()` 从调用方展开的候选资源投影目录，按 [Store 的生效规则](resource-store.md#生效版本与写入)选取版本，拷贝 `content`，合并各来源别名；同一别名指向不同 ID 时抛错。`createScope(catalog)` 独立执行本地模块，目录外的模块由父
Loader 解析并复用；`close()` 等待本地模块清理，关闭子作用域不关闭父 Loader 或父实例。

插件通过 [`ApplicationHost.moduleLoader`](../../packages/core/src/application/contracts.ts) 创建子作用域，只能导入和关闭子作用域；根 Loader 的目录、更新、订阅和关闭由宿主管理。

## 寻址与导入

- `$:/…` 按精确资源 ID 寻址；裸说明符使用调用方提供的别名，不能从包名或文件名推断。相对说明符按导入方资源地址解析；未写扩展名时尝试 `.js`、`.jsx`、`.mjs`、`.ts`、`.tsx`、`.json`、`.css`、`.txt`。
- `resolver` 是保留的导入属性。[内容模块编译](content-compilation.md#内容模块提供者)将该属性交给内容提供者解释，并在产物中只保留目标 ID；已有该属性的 Runtime 请求则直接使用说明符作为目标资源 ID，不调用内容提供者。
- 模块格式由 `content.mimeType` 决定，不能从 `.js` 后缀推断。[Build Host](../../tools/plugin-cli/src/build/resources.ts) 将编译目标转为 `text/x-lite-wiki-module` 函数体。Loader 直接执行，不调用 Runtime Compiler；执行失败也不按源码重试。构建校验、插件安装和 Worker 收集通过 `iterateRuntimeModuleRequests(record)` 读取源码导入或函数体中的 `require`、`__liteWikiImport` 字面量请求及其属性。
- JavaScript、TypeScript、JSX 和 TSX 源码在首次求值时才转译，包括预编译模块的同步依赖。子作用域使用根 Loader 的编译器；未注入时复用当前 realm 已发布的编译器，尚未发布则同步执行目录中 [`runtimeCompilerResourceId`](../../packages/runtime/src/bridge.ts) 指向的自包含脚本。浏览器产物保留该资源，供离线安装源码插件、源码覆盖和动态生成的内容使用。
- 模块请求扫描只把模板字面量的 `${…}` 插值作为代码处理，不解析模板文本中的 `import`；导入和转发导出不依赖语句末尾的分号。
- 普通 CSS、JSON、SVG 和 TXT 与 JavaScript 一样由 Runtime 内置，不需要声明插件扩展。`with { type: 'json' }` 解析 `application/json`，`with { type: 'text' }` 默认导出原始文本，`text/plain` 也接受 `type: 'text/plain'`。非代码资源需要支持的 `type` 属性。
- 模块实例按 **资源 ID + `type`** 缓存。同一资源可同时作为 JSON 和原文、或样式表和原文加载；同一解释复用实例，别名和 `resolver` 不影响实例身份。其他解释已缓存也不会跳过缺失或不匹配的 `type` 检查。
- `text/css` 以 `with { type: 'css' }` 导入时默认导出构造样式表；调用方持有引用并经 `document.adoptedStyleSheets` 挂载，裸副作用导入不挂载。同一资源复用样式表对象，内容更新用 `replaceSync` 原位生效；显式 `type` 导入 `.module.css`
  时访问原始资源；类名映射使用 [CSS Modules](css-modules.md)。
- `.module.css` 的包装和预览样式模块在求值时读取由 [`@lite-wiki/css-modules`](../../plugins/css-modules/src/lifecycle.ts) 激活时注册的运行时，未注册时抛错。使用 CSS Modules 的插件须在 `dependencies` 声明该插件；[激活顺序](plugin-system.md#插件激活与停用)保证激活时导入的样式在运行时可用后求值。插件停用时注销运行时；每次模块求值生成自己的样式表，由 `import.meta.hot.signal` 在模块失效或所在 Loader 关闭时移除。
- `import.meta.url` 是虚拟资源 ID，不是浏览器 URL；需要文本资源的 Blob URL 时用 `loader.createResourceUrl(id)`。资源发生变化或 Loader 释放时，旧 URL 会被撤销。

## 热更新

`loader.update(nextCatalog, { invalidate })` 串行更新目录；可选的 `invalidate` 显式指定失效项。更新比较内容、MIME 和导入解析结果，而非标题等元数据。失效沿已执行的静态、动态依赖向上走，每条路径都必须到达 `accept` 边界，否则独立宿主需要处理未接收的入口。返回值区分变更的 `changed`、图中失效的 `invalidated` 和未接收的
`unaccepted`，均按资源 ID 报告。内部按导入解释传播：CSS 样式表自接收更新时，读取同一资源原文的模块仍接收失效。原生 URL 动态导入不进入图。

| `import.meta.hot`             | 调用约定                                                                                                       |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `accept(callback?)`           | 由模块自身接收；重新执行后把新导出交给旧实例的回调。                                                           |
| `accept(specifier, callback)` | 接收指定依赖；回调收到该说明符实际导入的解释。无法区分多种解释时继续传播失效。依赖删除时回调收到 `undefined`。 |
| `signal`                      | 模块失效或 Loader 关闭时中止，用于解绑订阅、取消任务和同步清理。                                               |
| `onDispose(callback)`         | 登记需要等待的清理；Loader 在中止模块信号后等待回调，回调可异步并接收 `data`。                                 |
| `data`                        | 同一 Loader 中同一模块重新执行时复用的数据对象。                                                               |

Loader 在释放旧实例前通知 `before`，在重新求值前通知 `reload`，完成后通知 `after`；失败通过 `error` 报告并向调用方抛出。清理也覆盖执行失败的模块实例。编译器资源更新从使用它的源码模块向上传播；没有源码依赖的预编译模块保留实例。用源码覆盖预编译资源时应同时写入对应的源码 MIME，删除覆盖后重新使用预编译版本。

用 `loader.import(id, { reload: 'host' })` 标记的入口失效时报告为未接收，即使模块声明自接收，也只由宿主重新导入。Core 用这个选项加载准备、激活和主界面入口，防止 Loader 在应用重建后自行求值不再启用的入口。

浏览器中由 [Core](../../packages/core/src/application/runtime.ts) 把 Store 变更同步到 Loader。Store 和 Loader 的热更新订阅共用同一信号，在替换订阅或停止应用时中止。Core 内部与集成测试可用 `applicationRuntimeContext.hotUpdates.whenIdle()` 等待队列并观察失败；插件不负责同步目录。应用组合或插件声明变更、或者传播到未接收入口时，Core
在当前页面重建宿主；失败不会把资源改回旧值，修复后可再次更新。重建时如需[选择主界面](plugin-system.md#主界面挂载与清理)，新一轮热更新以选定后的启用状态为基线，不因该次选择再次重建。主界面清理与模块实例清理是不同的生命周期，内联 Boot 不由 Loader 更新。

验证入口：[Runtime 加载与热更新](../../packages/runtime/src/index.test.ts)、[Core 应用热更新](../../scripts/application-hot-update.test.ts)。
