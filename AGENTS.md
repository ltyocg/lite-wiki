# lite-wiki 协作约定

## 基本要求

- 总是使用简体中文沟通。
- 如果在 Windows 系统下，执行命令时优先使用 `pwsh.exe`，避免旧版 `powershell.exe` 带来的中文编码和 BOM 问题。
- 使用 `node` + `pnpm` 管理项目，不要改用 `npm`。
- 新增或重构逻辑优先使用 TypeScript / TSX，不直接新增 JavaScript 文件，除非必须兼容现有脚本。

## 项目结构

- `src/` 是主要业务代码目录，改动优先落在这里。
- `src/kernel/` 放与 React、浏览器和 Node 无关的内核契约：插件生命周期、Capability、Command、Event、Resource Store、Locale Registry 和 Application Manifest 类型。
- `src/platform/` 放宿主平台实现：`browser/` 负责 HTML 启动、Runtime API 和 Application Host；`persistence/` 负责 HTML/OPFS/本地资源适配；`localization/` 负责 i18n；`resources/` 负责 Resource Store 实现。
- `src/plugins/` 放第一方插件：`wiki-domain/` 放文档、组件、样式和内容种子；`preview/` 放 MDX/TSX/CSS Module 预览；`workspace-ui/` 放 React Shell、Workspace 状态和编辑交互；`lite-wiki/locales/` 放官方语言资源。
- `scripts/` 放 Node Build Host、Manifest 生成、资源收集和测试脚本；如需调整构建流程，优先复用这里的现有脚本。
- `dist/` 是产物目录，除非用户明确要求，否则不要手改构建产物。

插件边界约定：

- 第一方和外部插件使用同一套公开 Plugin API 和 capability 模型；
- `src/kernel/` 不得依赖 `src/platform/`、`src/plugins/`、React 或 Node；
- `src/plugins/wiki-domain/` 不得依赖 Platform、Preview、Workspace UI 或 `scripts/`；
- `src/plugins/preview/` 不得依赖 Persistence、Workspace UI 或 `scripts/`；
- `src/plugins/workspace-ui/` 通过 Application Host capability 使用 Runtime、Resource Store 和 Persistence；
- Application Manifest 由 `src/plugins/*/manifest.ts` 的插件定义聚合生成，不在构建脚本中重复维护插件身份。

## 开发与验证

- 安装依赖使用 `pnpm install`。
- 本地开发使用 `pnpm dev`。
- 代码格式化使用 `pnpm fmt`。
- 类型检查使用 `pnpm typecheck`。
- 完整构建使用 `pnpm build`。
- 代码检查使用 `pnpm lint`。
- 涉及构建链路、样式注入、运行时代码或页面渲染的改动，至少验证 `pnpm build`。
- 涉及类型、接口或模块边界的改动，至少验证 `pnpm typecheck`。
- 如果做了代码改动，回复时要说明实际执行过哪些验证；没执行的也要明确说明原因。

### 质量矩阵

质量矩阵是本项目的协作验证约定，代码改动完成后按改动范围执行：

| 改动范围                 | 必须覆盖的验证                                                                                             |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| 文档模型、路径和父子关系 | `scripts/test-document-model.ts`：ID、中文标题、重命名、移动、循环、删除保护、引用重写                     |
| 预览编译链路             | `scripts/test-preview-engine.ts`：MDX/TSX、缓存、取消、CSS/变量依赖、结构化诊断                            |
| 插件宿主与领域插件       | `scripts/test-plugin-system.ts`、`scripts/test-wiki-domain-plugin.ts`、`scripts/test-workspace-ui-plugin.ts` |
| Resource Store 契约      | `scripts/test-resource-store-contract.ts`：地址、分层 Store、事务和兼容实现                              |
| Locale Registry           | `scripts/test-locale-registry.ts`：注册、切换、订阅和重复检测                                             |
| 架构依赖边界             | `scripts/test-architecture-boundaries.ts`：Kernel、Platform、Preview、Wiki Domain、Workspace UI 依赖方向 |
| 导入解析和资源地址       | `scripts/test-quality-matrix.ts`：引号、注释、模板字符串、`export from`、动态 import 边界、编码地址        |
| CSS Module               | `scripts/test-quality-matrix.ts`：`@media`、`@supports`、属性选择器、`:global`、keyframes、本地 `composes` |
| 构建态/运行态一致性      | `scripts/test-quality-matrix.ts`：CSS Module 类名、动画名和导出映射一致                                    |
| HTML 保存和恢复边界      | `scripts/test-quality-matrix.ts`：标题转义、`<script>` 内容转义、JSON store 重新解析                       |

默认完整验证顺序为：

```text
pnpm fmt       # 仅在本次改动需要格式化时执行
pnpm typecheck
pnpm test
pnpm lint
pnpm build
```

`pnpm test` 必须运行完整质量矩阵；不要只运行单个测试脚本后宣称整体验证通过。涉及页面渲染、Worker、运行时 CSS 或构建产物时，还要启动 `pnpm dev` 或 `pnpm preview` 做浏览器冒烟测试，至少确认系统首页、MDX 示例、组件预览和控制台错误状态。

### 性能预算

性能数据用于建立和追踪基线，不设置强制上限，也不因为体积或模块大小超过历史基线而阻止构建。生产构建仍由 `scripts/lib/build-report.ts` 生成 `dist/lite-wiki.build-report.json`，用于观察 HTML、应用代码、vendor、内容种子、最大模块和预览运行时的变化。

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

每次涉及构建链路、运行时依赖、Worker、编译器、样式或资源的改动，都要对比最后一次可用基线。指标有变化时必须在回复中通知用户，至少说明变化的指标、变化前后数值和变化原因；指标没有变化也应说明已检查。不要手改 `dist/`，体积判断以最后一次生产构建生成的报告为准。

## 修改原则

- 保持产物尽可能小。实现功能时，持续关注编译后 HTML 的体积，不要为了小功能引入过重依赖或冗余运行时代码。
- 保持页面性能稳定。避免性能不友好的 CSS 写法、过深选择器、无必要的大范围重排或重复注入样式。
- 保持开发体验稳定。功能变更后，`dev` 和 `build` 两条链路都不能损坏。
- 涉及格式调整时，优先使用 `pnpm fmt`，并尽量只格式化本次改动相关的文件，避免引入无关的大面积 diff。
- 优先做增量修改，遵循现有目录划分和命名方式，不随意搬动模块。
- 没有明确理由时，不要引入新的基础设施、状态管理或大型依赖。

## 额外注意

- 如果改动涉及共享样式注入、样式产物同步或构建脚本，要特别检查开发态和构建态行为是否一致。
- 任何可能影响最终页面体积、首屏加载或运行时注入成本的改动，都应优先选择更轻量的方案。
