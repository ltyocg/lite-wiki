# lite-wiki 协作约定

## 基本规则

- 使用简体中文沟通。
- 使用 Node.js + pnpm；不要改用 npm。Windows 下优先使用 `pwsh.exe`。
- 新增或重构逻辑优先使用 TypeScript / TSX，不新增 JavaScript 源文件。
- 项目不维护旧版本。除非用户明确要求，否则不保留旧 API、兼容层、迁移逻辑、回退路径或双写/双读。
- 保留工作区中已有的用户修改；不要使用 `git reset --hard`、`git checkout --` 等破坏性恢复命令。
- 不要手动修改 `dist/`，产物通过构建生成。

## 目录职责

- `packages/core/`：Kernel 契约、Platform 实现和应用入口。
- `packages/boot/`：Core 加载前执行的 HTML 启动入口，负责快照解析与校验、Bundle 展开、生效资源选择和模块别名收集，再启动共享 Runtime。
- `packages/runtime/`：Boot、Core 和 Preview 共用的模块运行时和启动桥接协议，只接收已整理的最小资源目录，不解释快照、Bundle 或资源版本。
- `packages/plugin-cli/`：插件检查、脚手架和独立构建工具，只运行在 Build Host，不进入浏览器运行时。
- `scripts/`：应用构建、Manifest、内容收集和测试脚本。
- `plugins/wiki-domain/`：文档、组件、样式等内容领域模型和工具。
- `plugins/document-organization/`：文档路径、父子关系、链接解析和工作区组织服务。
- `plugins/preview/`：MDX/TSX/CSS Module 编译和预览运行时。
- `plugins/workspace-ui/`：React Shell、Workspace 状态和编辑交互，通过 Core 公开 API 和插件宿主接口协作。
- `plugins/css-modules/`：CSS Module 服务。
- `plugins/minimal-shell/`、`plugins/tiddlywiki-shell/`：独立 Application Shell 插件。
- `content/`：随应用发布的内容，由构建脚本转换为 Resource Bundle；不是运行时权威数据。

## 依赖边界

- Boot 不依赖 Core；Boot 与 Core 只能通过 Runtime Bridge 解耦。
- 启动快照类型只属于 Boot；Runtime 不依赖 Boot、Core、插件或构建脚本。Core 使用自己的资源契约解析原始快照。
- Core Kernel 不依赖 Core Platform、插件、React 或 Node。
- Wiki Domain 不得依赖 Document Organization、Preview、Workspace UI 或 `scripts/`。
- Document Organization 只能依赖 Core 和 Wiki Domain。
- Preview 不得依赖 Workspace UI 或 `scripts/`；它可以使用 Core、Wiki Domain、Document Organization 和 CSS Modules 提供的能力。
- Workspace UI 不得直接依赖 Core Platform、Persistence 或 `scripts/`，应通过 Core 公开 API 和 Application Host 接口使用它们。
- 插件之间通过公开 Plugin API、contribution 和事件协作，不直接访问其他插件的内部实现。

## 插件与资源身份

- 每个 `plugins/*/` 目录是独立 workspace plugin package，入口为 `src/index.ts`，并在 `package.json` 声明 `liteWiki.kind: "plugin"`。
- 插件 `id` 是全局唯一身份，也是 `$:/plugins/<plugin-id>/...` 的资源前缀；不再维护额外的 `resourceNamespace`。
- 插件 ID 使用 npm 包名格式：`name` 或 `@scope/name`，只能包含小写 ASCII 字母、数字、点号、下划线和连字符，最长 214 个字符；构建期和运行时都必须拒绝非法或重复 ID。
- `@lite-wiki/core` 是唯一 Core 包，不能根据 npm scope 判断插件身份。
- `$:/core/`、`$:/plugins/<plugin-id>/` 和 `$:/dependencies/` 是 ResourceId 的保留命名空间前缀；普通 ResourceId 的路径部分仍按不透明字符串处理。
- 资源没有通用 layer 概念；每个 ResourceId 最多有一个 `original` 和一个 `shadow`，effective 资源固定为 `shadow ?? original`。`editable` 只表达 original 是否可以直接修改，不表达资源来源。资源命名空间由 ResourceId 前缀表达，业务元数据放在 fields 中。

## 开发与验证

```bash
pnpm install
pnpm fmt
pnpm typecheck
pnpm test
pnpm lint
pnpm build
```

- `pnpm test` 会运行完整测试矩阵；类型、接口、模块边界或运行时改动至少执行 `pnpm typecheck` 和 `pnpm test`。
- 涉及构建链路、运行时、Worker、样式或页面渲染的改动至少执行 `pnpm build`。
- 插件可单独执行：`pnpm --dir plugins/<name> check` 和 `pnpm --dir plugins/<name> build`。
- 构建链路或运行时体积有变化时，检查 `dist/lite-wiki.build-report.json`，关注 HTML、应用代码、vendor、Preview Worker、Preview Runtime 和重复资源数量。

## 修改原则

- 优先在现有模块内增量修改，不引入没有必要的基础设施、大型依赖或额外状态管理。
- 遵循现有模块边界；如果目标设计与旧实现冲突，直接删除或重构旧实现。
- 修改后至少检查 `git diff --check`，并按改动风险执行相应验证。
