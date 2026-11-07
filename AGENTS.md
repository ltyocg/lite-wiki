# lite-wiki 协作约定

本文件是仓库级权威约定：基本规则、目录索引、跨包依赖边界、插件与资源身份协议、开发验证与修改原则。各包的详细职责与包内约定在对应目录的 `AGENTS.md`，属于就地指导；涉及跨包契约时以本文件为准。

## 基本规则

- 使用 Node.js + pnpm；不要改用 npm；
- 新增或重构逻辑优先使用 TypeScript / TSX，不新增 JavaScript 源文件。
- 除非用户明确要求，否则不保留旧 API、兼容层、迁移逻辑、回退路径或双写/双读。

## 目录索引

平台（`packages/`）：

- `core/`：Kernel 契约、Platform 实现、应用入口和预览编译底座。
- `boot/`：Core 加载前执行的 HTML 启动入口。
- `runtime/`：Boot 和 Core 共用的模块运行时和启动桥接协议。
- `plugin-cli/`：插件检查、脚手架和独立构建工具，只运行在 Build Host。

插件（`plugins/`）：

- `wiki-domain/`：文档、组件、样式等内容领域模型和工具。
- `mdx/`：MDX/Markdown 内容支持插件。
- `workspace-ui/`：React Shell、Workspace 状态、编辑交互和预览渲染层。
- `css-modules/`：CSS Module 服务。
- `react/`：React 聚合插件。
- `minimal-shell/`、`tiddlywiki-shell/`：独立 Application Shell 插件。
- `loading/`：启动加载遮罩。
- `noscript/`：无脚本环境降级内容。

其他：

- `scripts/`：应用构建、Manifest、内容收集和测试脚本。
- `content/`：随应用发布的内容。

各目录的详细职责与包内约定见该目录下的 `AGENTS.md`。

## 依赖边界

Boot / Core / Runtime：

- Boot 不依赖 Core；两者只能通过 Runtime Bridge 解耦。
- 启动快照类型只属于 Boot。
- Runtime 不依赖 Boot、Core、插件或构建脚本。
- Core 使用自己的资源契约解析原始快照。

插件：

- Wiki Domain 不得依赖 Workspace UI 或 `scripts/`。
- Workspace UI（含预览渲染层）不得直接依赖 Core Platform、Persistence 或 `scripts/`，应通过 Core 公开 API 和 Application Host 接口使用它们；可以使用 Core、Wiki Domain、CSS Modules 和 React 插件提供的能力，但不直接 import 内容编译实现。
- 提供内容编译 handler 或依赖解析模块的插件（MDX、React、CSS Modules、Wiki Domain 等）不得反向依赖 Workspace UI 或 `scripts/`；协议类型在插件内就地声明（结构化兼容），由编译 Worker 加载时的形状校验和集成测试兜底。
- 插件之间通过各插件自行定义的公开 API 协作，不直接访问其他插件的内部实现。

## 插件与资源身份

### 包身份与发布

- 每个 `plugins/*/` 目录是独立 workspace plugin package，入口为 `src/index.ts`，并在 `package.json` 声明 `liteWiki.kind: "plugin"`。
- 包的 `name/version` 是插件身份和版本的唯一手写来源。
- 插件包必须使用明确的 `exports`，不发布 wildcard；跨插件导入只能使用公开子路径，Build Host 模块不得进入 Browser 或 Worker 目录。
- 构建器从包的 `exports` 生成 Bundle 的 `moduleAliases`，源码模式保留源码原文；Runtime 只使用调用方提供的别名，不按 Core 或插件目录推导公开路径。
- 插件 `id` 是全局唯一身份，也是 `$:/plugins/<plugin-id>/...` 的资源前缀，不再维护额外的 `resourceNamespace`。ID 使用 npm 包名格式（`name` 或 `@scope/name`，只能包含小写 ASCII 字母、数字、点号、下划线和连字符，最长 214 个字符），构建期和运行时都必须拒绝非法或重复 ID。
- `@lite-wiki/core` 是唯一 Core 包，不能根据 npm scope 判断插件身份。

### 入口与清单声明

- 入口默认导出 `definePlugin` 纯描述，接入 Core 的副作用在 `activate` 中发生；普通 API 的初始化由插件自己定义。
- HTML、Build Host 入口、可选的 `importResolvers` 内联数组、可选的 `contentTypes` 和可选的 `dependencyResolver` 声明在 `package.json` 的 `liteWiki` 字段，由构建生成 Manifest。
- 插件样式在代码里以 `import sheet from '...' with { type: 'css' }` 导入并用 `document.adoptedStyleSheets` 挂载，不做清单声明。

### 插件规范与生命周期

- Core 插件规范只描述 Core 实际消费的扩展（例如 Shell、HTML）与启动/停止通知。插件自己的服务、命令、事件、注册设施和 API 形状由插件自由定义，使用方通过公开文件直接 import，不进入 Core 服务容器或领域注册表。
- 插件内部对象由插件或创建者负责初始化和释放。Core 只通知停止并调用插件的 dispose，不为自定义对象登记档案或推导服务就绪依赖；模块级 API 可以用 `import.meta.hot.dispose` 管理自己的生命周期。

### 资源模型

- `$:/core/`、`$:/plugins/<plugin-id>/` 和 `$:/dependencies/` 是 ResourceId 的保留命名空间前缀；普通 ResourceId 的路径部分按不透明字符串处理。
- Core 只认识平台自身的 `core`/`plugin`/`dependency` 三种 bundleType，不定义内容 Bundle。
- 资源没有通用 layer 概念：每个 ResourceId 最多一个 `original` 和一个 `shadow`，effective 资源固定为 `shadow ?? original`；`editable` 只表达 original 是否可以直接修改，不表达资源来源。
- 资源命名空间由 ResourceId 前缀表达，业务元数据放在 fields 中。
- 用户内容（`$:/documents` Bundle、`$:/components/<路径>` 松散资源、导入语法）是 Wiki Domain 的领域约定，详见 `plugins/wiki-domain/AGENTS.md`。
- text/css 资源以 `with { type: 'css' }` 导入时由 Runtime 作为样式表模块执行，`with { type: 'text' }` 仍读取原始文本；执行语义详见 `packages/runtime/AGENTS.md`。

### 编译扩展机制

`importResolvers`、`contentTypes`、`dependencyResolver` 三种扩展走同一机制流转：插件在 `package.json` 的 `liteWiki` 字段声明 → 构建期随 PluginManifest 进入插件 Bundle → Core 编译引擎每次编译时从插件 manifest 收集。校验分工：Core 只做结构校验，应用组装构建校验命名 pattern 与跨插件重名（`dependencyResolver` 校验跨插件唯一）。第三方插件注册任何一种扩展都不需要改组合根。

| 扩展                 | 声明形状                                                           | 协议模块                                                                          | 运行时作用                                                                                                                             |
| -------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `importResolvers`    | 字符串数组（如 Wiki Domain 的 `["documents"]`）                    | —                                                                                 | resolver 名称即同名实体池的寻址方式；文档以 `with { resolver: '<名称>' }` 导入属性按标题路径导入，key 由 Runtime 作为协议保留 key 剥离 |
| `contentTypes`       | `[{ contentType, module }]`，module 指向 handler worker 模块源文件 | 导出 `compile(source, { contentType, path, purpose, title })`，构建为自包含单文件 | 收集 contentType → handler 模块映射随编译请求进 Worker，Worker 按 contentType 分发                                                     |
| `dependencyResolver` | module 指向解析模块源文件                                          | 导出 `resolveDependency(specifier, origin)`，构建为自包含单文件                   | 为编译底座提供实体池与说明符寻址（如 `$:/components/` 前缀、相对导入、documents 池约定）                                               |

- 编译底座不持有实体分类：contentType 决定交给哪个 handler，实体池与说明符寻址完全由领域插件的解析模块注入。Wiki Domain 的解析约定见其 AGENTS.md，编译实现由 mdx 等 handler 插件提供。
- react 等宿主桥接说明符经编译请求的 hostModules 数据放行，由 Workspace UI 的渲染层在主线程解析。

## 开发与验证

```bash
pnpm install
pnpm fmt
pnpm typecheck
pnpm test
pnpm lint
pnpm build
```

- `pnpm test`（vitest run）会运行完整测试矩阵；类型、接口、模块边界或运行时改动至少执行 `pnpm typecheck` 和 `pnpm test`。
- 测试约定：vitest 配置在根 `vitest.config.ts`，forks 池串行执行（不得假设测试可并行）；测试文件与被测源码同名共置——`foo.ts` 的测试是同目录 `foo.test.ts`（同包被测文件直接 `./foo.ts` 导入，协作者走包名或公开子路径），包入口的组合行为用 `index.test.ts`，被测主体横跨多个包的集成测试放 `scripts/*.test.ts`；测试文件不受架构依赖边界扫描约束，但不得声明为包 `exports`，且 `src/` 内不放 `.json/.css/.txt` 测试 fixture（插件资源收集按扩展名扫描 `src`，会静默进入 Bundle）；DOM 测试用显式 `new JSDOM()` 自备宿主（jsdom 缺 `adoptedStyleSheets`，用 `scripts/lib/dom-stubs.ts` 的桩），不用 `@vitest-environment`；运行子集用 `pnpm test -- <路径子串>`。
- 涉及构建链路、运行时、Worker、样式或页面渲染的改动至少执行 `pnpm build`。
- 插件可单独执行：`pnpm --dir plugins/<name> check` 和 `pnpm --dir plugins/<name> build`。
- 构建链路或运行时体积有变化时，检查 `dist/lite-wiki.build-report.json`，关注 HTML、应用代码、vendor、Preview Worker、Preview Runtime 和重复资源数量。

## 修改原则

- 优先在现有模块内增量修改，不引入没有必要的基础设施、大型依赖或额外状态管理。
- 遵循现有模块边界；如果目标设计与旧实现冲突，直接删除或重构旧实现。
- 修改后至少检查 `git diff --check`，并按改动风险执行相应验证。
