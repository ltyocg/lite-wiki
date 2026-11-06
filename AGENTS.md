# lite-wiki 协作约定

## 基本规则

- 使用简体中文沟通。
- 使用 Node.js + pnpm；不要改用 npm。Windows 下优先使用 `pwsh.exe`。
- 新增或重构逻辑优先使用 TypeScript / TSX，不新增 JavaScript 源文件。
- 项目不维护旧版本。除非用户明确要求，否则不保留旧 API、兼容层、迁移逻辑、回退路径或双写/双读。
- 保留工作区中已有的用户修改；不要使用 `git reset --hard`、`git checkout --` 等破坏性恢复命令。
- 不要手动修改 `dist/`，产物通过构建生成。

## 目录职责

- `packages/core/`：Kernel 契约、Platform 实现、应用入口和预览编译底座——编译协议、编译核心（contentType 分发、依赖图与循环检测、LRU 缓存、导入白名单、诊断协议）、Worker 调度与热重启；编译 Worker 是 Core 自带资源（`$:/core/preview-worker.js` 与 `$:/core/preview-compiler.js`），由应用构建按固定入口生成，不经插件声明。
- `packages/boot/`：Core 加载前执行的 HTML 启动入口，负责快照解析与校验、Bundle 展开、生效资源选择和模块别名收集，再启动共享 Runtime。
- `packages/runtime/`：Boot 和 Core 共用的模块运行时和启动桥接协议，只接收已整理的最小资源目录，不解释快照、Bundle 或资源版本。
- `packages/plugin-cli/`：插件检查、脚手架和独立构建工具，只运行在 Build Host，不进入浏览器运行时。
- `scripts/`：应用构建、Manifest、内容收集和测试脚本（跨包集成测试：真实构建、HTML 输出、应用热更新、插件 CLI、仓库级结构）。
- `plugins/wiki-domain/`：文档、组件、样式等内容领域模型和工具，包含文档路径、父子关系、链接解析、工作区组织服务和预览依赖解析模块（实体池寻址约定）。
- `plugins/mdx/`：MDX/Markdown 内容支持插件——内容编译 handler（`text/markdown` 与 `text/mdx`）和 MDX 文档的默认渲染组件（a/img）。
- `plugins/workspace-ui/`：React Shell、Workspace 状态、编辑交互和预览渲染层——React 渲染组件（错误卡、渲染器壳）、编译产物的 Blob URL 模块图、scope 注册表和用户 API（`@lite-wiki/workspace-ui/user`），通过 Core 公开 API 和插件宿主接口协作。
- `plugins/css-modules/`：CSS Module 服务，并声明 `text/css` 的编译 handler。
- `plugins/react/`：React 聚合插件——React Compiler 构建贡献（PluginBuildHook）、预览编译产物的 React 模块供给，并声明 `text/jsx`/`text/tsx` 的编译 handler。
- `plugins/minimal-shell/`、`plugins/tiddlywiki-shell/`：独立 Application Shell 插件。
- `content/`：随应用发布的内容，由构建脚本转换为 Resource Bundle；不是运行时权威数据。

## 依赖边界

- Boot 不依赖 Core；Boot 与 Core 只能通过 Runtime Bridge 解耦。
- 启动快照类型只属于 Boot；Runtime 不依赖 Boot、Core、插件或构建脚本。Core 使用自己的资源契约解析原始快照。
- Core Kernel 不依赖 Core Platform、插件、React 或 Node。
- Core 的预览编译底座不依赖插件与 React：领域寻址规则（实体池、`$:/components/` 解析）经依赖解析模块注入，宿主桥接说明符（react、用户 API）经 hostModules 数据放行。
- Wiki Domain 不得依赖 Workspace UI 或 `scripts/`。
- Workspace UI（含预览渲染层）不得直接依赖 Core Platform、Persistence 或 `scripts/`，应通过 Core 公开 API 和 Application Host 接口使用它们；它可以使用 Core、Wiki Domain、CSS Modules 和 React 插件提供的能力，但不直接 import 内容编译实现。
- 提供内容编译 handler 或依赖解析模块的插件（MDX、React、CSS Modules、Wiki Domain 等）不得反向依赖 Workspace UI 或 `scripts/`；协议类型在插件内就地声明（结构化兼容），由编译 Worker 加载时的形状校验和集成测试兜底。
- 插件之间通过各插件自行定义的公开 API 协作，不直接访问其他插件的内部实现。

## 插件与资源身份

- 每个 `plugins/*/` 目录是独立 workspace plugin package，入口为 `src/index.ts`，并在 `package.json` 声明 `liteWiki.kind: "plugin"`。
- 包的 `name/version` 是插件身份和版本的唯一手写来源；入口默认导出 `definePlugin` 纯描述，接入 Core 的副作用在 `activate` 中发生，普通 API 的初始化由插件自己定义。HTML、Build Host 入口、可选的 `importResolvers` 内联数组、可选的 `contentTypes` 和可选的 `dependencyResolver` 声明在 `liteWiki`，由构建生成
  Manifest；插件样式在代码里以
  `import sheet from '...' with { type: 'css' }` 导入并用 `document.adoptedStyleSheets` 挂载，不做清单声明。
- Core 插件规范只描述 Core 实际消费的扩展（例如 Shell、HTML）与启动/停止通知。插件自己的服务、命令、事件、注册设施和 API 形状由插件自由定义，使用方通过公开文件直接 import；不进入 Core 服务容器或领域注册表。
- 插件内部对象由插件或创建者负责初始化和释放。Core 只通知停止并调用插件的 dispose，不为自定义对象登记档案或推导服务就绪依赖；模块级 API 可以用 import.meta.hot.dispose 管理自己的生命周期。
- 插件包必须使用明确的 `exports`，不发布 wildcard；跨插件导入只能使用公开子路径，Build Host 模块不得进入 Browser 或 Worker 目录。
- 构建器从包的 `exports` 生成 Bundle 的 `moduleAliases`，源码模式保留源码原文；Runtime 只使用调用方提供的别名，不按 Core 或插件目录推导公开路径。
- 插件 `id` 是全局唯一身份，也是 `$:/plugins/<plugin-id>/...` 的资源前缀；不再维护额外的 `resourceNamespace`。
- 插件 ID 使用 npm 包名格式：`name` 或 `@scope/name`，只能包含小写 ASCII 字母、数字、点号、下划线和连字符，最长 214 个字符；构建期和运行时都必须拒绝非法或重复 ID。
- `@lite-wiki/core` 是唯一 Core 包，不能根据 npm scope 判断插件身份。
- `$:/core/`、`$:/plugins/<plugin-id>/` 和 `$:/dependencies/` 是 ResourceId 的保留命名空间前缀；普通 ResourceId 的路径部分仍按不透明字符串处理。Core 只认识平台自身的 `core`/`plugin`/`dependency` 三种 bundleType，不定义内容 Bundle。
- 用户内容是 Wiki Domain 的领域约定：用户文档存入 `$:/documents` Bundle（bundleType: `documents`，Bundle 及其条目可写，条目 id 是 22 位 base62 随机串，128 位熵、`0-9A-Za-z`）；组件和样式是 Store 顶层的松散 Resource，id 由内容路径派生（`$:/components/<路径>`；`$:/components/` 是 Wiki Domain 层面的前缀，Core
  不解释）。组件/样式的完整文件路径存于 `fields.title`，父路径段不能是文件（`.jsx/.tsx/.module.css` 结尾）。导入语法：组件/样式直接用 `$:/components/<路径>` ResourceId 作为 import 说明符，不需要导入属性，编译时不做说明符转译；文档用 `with { resolver: '<名称>' }` 导入属性按标题路径导入，`resolver` key 由
  Runtime
  作为协议保留 key 剥离。名称由插件在 package.json `liteWiki.importResolvers` 声明（字符串数组，如 Wiki Domain 的 `["documents"]`），构建期随 PluginManifest 进入插件 Bundle（Core 只做结构校验），应用组装构建校验命名 pattern 与跨插件重名，Core 编译引擎每次编译时从插件 manifest 收集；resolver
  名称即同名实体池的寻址方式，第三方插件注册 resolver
  名称不需要改组合根。内容编译 handler 由插件在 package.json `liteWiki.contentTypes` 声明（`[{ contentType, module }]`，module 指向 handler worker 模块源文件，构建为自包含单文件），同一机制流转：Core 只做结构校验，应用组装构建校验 contentType 命名 pattern 与跨插件重名，Core 编译引擎
  每次编译时从插件 manifest 收集 contentType → handler 模块映射并随编译请求进 Worker，Worker 按 contentType 分发；handler 协议是导出 `compile(source, { contentType, path, purpose, title })`
  的模块，第三方插件注册新内容类型不需要改组合根。编译底座不持有实体分类：contentType 决定交给哪个 handler，实体池与说明符寻址由领域插件在 package.json `liteWiki.dependencyResolver` 声明的解析模块提供（module 指向 worker 模块源文件，构建为自包含单文件，应用组装构建校验跨插件唯一，协议是导出
  `resolveDependency(specifier, origin)` 的模块）——Wiki Domain 的 resolver 声明 `$:/components/` 前缀、相对导入与 documents 池约定（documents 池经 importResolvers 的名称寻址，标题路径 + scope 包装），编译实现由 mdx 等 handler 插件提供；react 等宿主桥接说明符经编译请求的 hostModules 数据放行，由 Workspace UI
  的渲染层在主线程解析。
- 资源没有通用 layer 概念；每个 ResourceId 最多有一个 `original` 和一个 `shadow`，effective 资源固定为 `shadow ?? original`。`editable` 只表达 original 是否可以直接修改，不表达资源来源。资源命名空间由 ResourceId 前缀表达，业务元数据放在 fields 中。
- text/css 资源以 `with { type: 'css' }` 导入时由 Runtime 作为样式表模块执行：默认导出构造样式表，同一资源始终复用同一对象，文本热更新原地 replaceSync 不失效使用方。挂载由使用方以 `document.adoptedStyleSheets` 承接（原生 CSS Module 语义）；不绑定默认导出的裸副作用导入拿不到样式表引用，自然无作用。`with { type: 'text' }` 仍读取原始文本，`.module.css` 走 CSS Module 包装模块。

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
- 测试约定：vitest 配置在根 `vitest.config.ts`，forks 池串行执行（不得假设测试可并行）；测试文件与被测源码同名共置——`foo.ts` 的测试是同目录 `foo.test.ts`（同包被测文件直接 `./foo.ts` 导入，协作者走包名或公开子路径），包入口的组合行为用 `index.test.ts`，被测主体横跨多个包的集成测试放 `scripts/*.test.ts`
  ；测试文件不受架构依赖边界扫描约束，但不得声明为包 `exports`，且 `src/` 内不放 `.json/.css/.txt` 测试 fixture（插件资源收集按扩展名扫描 `src`，会静默进入 Bundle）；DOM 测试用显式 `new JSDOM()` 自备宿主（jsdom 缺 `adoptedStyleSheets`，用 `scripts/lib/dom-stubs.ts` 的桩），不用 `@vitest-environment`；运行子集用
  `pnpm test -- <路径子串>`。
- 涉及构建链路、运行时、Worker、样式或页面渲染的改动至少执行 `pnpm build`。
- 插件可单独执行：`pnpm --dir plugins/<name> check` 和 `pnpm --dir plugins/<name> build`。
- 构建链路或运行时体积有变化时，检查 `dist/lite-wiki.build-report.json`，关注 HTML、应用代码、vendor、Preview Worker、Preview Runtime 和重复资源数量。

## 修改原则

- 优先在现有模块内增量修改，不引入没有必要的基础设施、大型依赖或额外状态管理。
- 遵循现有模块边界；如果目标设计与旧实现冲突，直接删除或重构旧实现。
- 修改后至少检查 `git diff --check`，并按改动风险执行相应验证。
