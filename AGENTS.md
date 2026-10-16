# lite-wiki 协作约定

## 基本要求

- 总是使用简体中文沟通。
- 如果在 Windows 系统下，执行命令时优先使用 `pwsh.exe`，避免旧版 `powershell.exe` 带来的中文编码和 BOM 问题。
- 使用 `node` + `pnpm` 管理项目，不要改用 `npm`。
- 新增或重构逻辑优先使用 TypeScript / TSX，不直接新增 JavaScript 文件。

## 当前阶段约定

- 项目当前处于早期开发阶段，没有任何外部使用者，也没有需要维护的历史版本。
- 所有新增功能、重构、接口调整、数据模型和存储格式变更、配置变更、插件 API 变更以及构建链路调整，均不考虑向后兼容、旧数据迁移、兼容旧版本、兼容旧调用方或保留旧实现路径。
- 除非用户明确提出兼容要求，否则不要为了兼容性增加适配层、转换逻辑、双写/双读、回退分支、弃用周期、旧 API 别名或其他额外复杂度。
- 如果现有实现与目标设计冲突，直接按目标设计修改或删除旧实现，不要默认保留兼容路径。

## 项目结构

- `packages/core/` 是剩余的核心包，放 Kernel 契约、平台实现和应用入口：`packages/core/src/kernel/` 放插件生命周期、Capability、Event、Contribution、Resource Store、Locale Registry 和 Application Manifest 类型；`packages/core/src/platform/` 放浏览器启动、Persistence、i18n 和 Resource Store 实现。
- `plugins/wiki-domain/` 是内容领域插件，放文档、组件、样式实体、内容类型和通用内容工具；默认示例内容不属于插件。
- `plugins/document-organization/` 是文档组织插件，当前提供树状路径、父子关系、文档链接解析、文档变更和工作区组织服务。
- `content/` 放当前应用随附的文档、示例组件和样式种子，由 `scripts/lib/application-content.ts` 在构建时转换为 `lw://state` 和 `lw://home` 资源。
- `plugins/preview/` 是预览插件，放 MDX/TSX/CSS Module 编译和运行时。
- `plugins/workspace-ui/` 是 Workspace UI 插件，放 React Shell、Workspace 状态和编辑交互。
- `plugins/minimal-shell/` 和 `plugins/tiddlywiki-shell/` 是独立的 Application Shell 插件。
- `plugins/*/` 下的每个目录都是独立 workspace plugin package；插件包的默认导出同时满足构建期定义和运行时插件契约。
- `packages/plugin-cli/` 是 LiteWiki Plugin 专用脚手架，负责插件创建、结构检查和独立资源构建；它不属于浏览器运行时，也不进入应用 HTML。每个 `plugins/*` 子包都通过 `devDependencies` 和 `check`/`build` 脚本使用它。
- `scripts/` 放 Node Build Host、Manifest 生成、资源收集和测试脚本；如需调整构建流程，优先复用这里的现有脚本。
- `dist/` 是产物目录，除非用户明确要求，否则不要手改构建产物。

插件边界约定：

- 第一方和外部插件使用同一套公开 Plugin API 和 capability 模型；
- `packages/core/src/kernel/` 不得依赖 `packages/core/src/platform/`、React 或 Node；
- `plugins/wiki-domain/` 不得反向依赖 Platform、Preview、Workspace UI 或 `scripts/`；
- `plugins/document-organization/` 只能依赖 Core 和 Wiki Domain，不得依赖 Preview、Workspace UI 或 `scripts/`；
- `plugins/preview/` 不得依赖 Persistence、Workspace UI 或 `scripts/`；
- `plugins/workspace-ui/` 通过 Application Host capability 使用 Runtime、Resource Store 和 Persistence；
- Application Manifest 由 `scripts/lib/first-party-plugin-catalog.ts` 聚合各插件包的默认插件模块生成；插件包自身只维护插件定义，不在构建脚本中重复维护插件身份。

插件身份与资源地址约定：

- 插件 `id` 是插件市场的全局唯一身份，也是 `lw://system/plugins/<plugin-id>/...` 的资源路径根，不再额外维护 `resourceNamespace`；
- 插件 ID 使用 npm 包名形式 `name` 或 `@scope/name`；使用小写 ASCII 字母、数字、点号、下划线和连字符，非 scoped name 不得以 `.`, `_`, `-` 开头且不能是 `node_modules` 或 `favicon.ico`，scoped name 不得以点号开头，完整 ID 总长度不超过 214 个字符；
- 插件市场负责分配和保证完整插件 ID 的全局唯一性；构建期和运行时都必须拒绝非法或重复 ID；
- `@lite-wiki/core` 是唯一的 Core 包，构建器通过精确包名识别它；其他 LiteWiki Plugin 包必须在 `package.json` 声明 `liteWiki.kind: "plugin"`，不得根据 npm scope 推断插件身份。
- Build Host 根据插件 `index.ts` 所在目录推导源码目录，并根据依赖包的 `liteWiki.kind` 读取第三方依赖归属；插件目录可以只包含这一个入口文件，源码目录不属于插件公共身份，也不进入运行时 Manifest。
- `lw://` 资源地址的 host 固定为 `home`、`system`、`vendor`、`state`、`temp`；用户内容统一放在 `lw://home/`，应用状态放在 `lw://state/`，可清理的临时资源放在 `lw://temp/`，不得将用户目录扩展为新的顶层 host。
- Resource Address 使用 `host` 表示 URL host，使用 `path` 表示 host 下的逻辑路径；不要再使用 `namespace` 表示资源 host。

## 开发与验证

- 安装依赖使用 `pnpm install`。
- 代码格式化使用 `pnpm fmt`。
- 类型检查使用 `pnpm typecheck`。
- 测试使用 `pnpm test`。
- 代码检查使用 `pnpm lint`。
- 完整构建使用 `pnpm build`。
- 插件脚手架可使用根目录的 `pnpm plugin -- <create|check|build>`，也可在插件子包中使用 `pnpm check` 和 `pnpm build`；创建和构建插件时不需要启动开发服务器。
- 按改动范围执行下方质量矩阵；涉及构建链路、样式注入、运行时代码或页面渲染的改动至少执行 `pnpm build`，涉及类型、接口或模块边界的改动至少执行 `pnpm typecheck`。
- 默认验证顺序为：`pnpm fmt`（需要时）、`pnpm typecheck`、`pnpm test`、`pnpm lint`、`pnpm build`。
- `pnpm test` 必须运行完整质量矩阵。

### 质量矩阵

| 改动范围                 | 必须覆盖的验证                                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| 文档模型、路径和父子关系 | `scripts/test-document-model.ts`：ID、中文标题、重命名、移动、循环、删除保护、引用重写                       |
| 预览编译链路             | `scripts/test-preview-engine.ts`：MDX/TSX、缓存、取消、CSS/变量依赖、结构化诊断                              |
| 插件宿主与领域插件       | `scripts/test-plugin-system.ts`、`scripts/test-wiki-domain-plugin.ts`、`scripts/test-workspace-ui-plugin.ts` |
| Resource Store 契约      | `scripts/test-resource-store-contract.ts`：地址、分层 Store、事务和兼容实现                                  |
| Locale Registry          | `scripts/test-locale-registry.ts`：注册、切换、订阅和重复检测                                                |
| 架构依赖边界             | `scripts/test-architecture-boundaries.ts`：Kernel、Platform、Preview、Wiki Domain、Workspace UI 依赖方向     |
| 导入解析和资源地址       | `scripts/test-quality-matrix.ts`：引号、注释、模板字符串、`export from`、动态 import 边界、编码地址          |
| CSS Module               | `scripts/test-quality-matrix.ts`：`@media`、`@supports`、属性选择器、`:global`、keyframes、本地 `composes`   |
| 构建态/运行态一致性      | `scripts/test-quality-matrix.ts`：CSS Module 类名、动画名和导出映射一致                                      |
| HTML 保存和恢复边界      | `scripts/test-quality-matrix.ts`：标题转义、`<script>` 内容转义、JSON store 重新解析                         |

### 性能基线

生产构建由 `scripts/lib/build-report.ts` 生成 `dist/lite-wiki.build-report.json`，用于追踪以下指标，不设置强制上限，也不因超过历史基线阻止构建：

当前记录的指标包括：

- HTML 总大小；
- 应用代码大小；
- vendor 大小；
- 内置非代码资源大小；
- 内容种子大小；
- 最大单模块大小；
- Preview Worker 大小；
- 预览运行时总大小；
- 重复资源数量。

涉及构建链路、运行时依赖、Worker、编译器、样式或资源的改动，都要对比最后一次可用基线，并说明变化指标、前后数值和原因。体积判断以最后一次生产构建生成的报告为准。

## 修改约束

- 优先在现有目录内增量修改，遵循模块边界和命名方式；没有明确理由时，不引入新的基础设施、状态管理或大型依赖。
- 保持 `pnpm build` 链路可用；涉及共享样式注入、样式产物同步或构建脚本时，检查构建态行为的一致性。
- 关注最终页面体积、首屏加载和运行时注入成本，避免冗余资源、运行时代码和大范围重排。
