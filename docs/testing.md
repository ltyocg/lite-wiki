# 开发验证与测试约定

## 验证矩阵

按受影响的行为选择检查；同时命中多项时合并执行。全局命令见[根约定](../AGENTS.md#命令与验证)。

| 改动范围                                 | 至少验证                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| 仅文档或 `AGENTS.md`                     | 对改动文件执行 `pnpm fmt --check <路径>`，核对相对链接、锚点和命令；无须跑代码测试或构建。 |
| 类型、接口、模块边界或运行时             | `pnpm typecheck` 和完整的 `pnpm test`。                                                    |
| 构建链路、运行时、Worker、样式或页面渲染 | `pnpm build`。                                                                             |

`pnpm test` 执行完整 Vitest 矩阵。开发时可用 `pnpm test <路径子串>` 运行子集，例如 `pnpm test scripts/architecture-boundaries.test.ts`；不要用子集代替矩阵要求的完整验证。插件独立检查和构建见[插件打包指南](cookbook/adding-a-plugin.md#3-检查并独立打包)。

## 产物检查

修改构建选择或启动链路时，串行构建默认 Wiki、Minimal UI、TiddlyWiki UI、多主界面、部分源码和全源码组合；影响门禁或导出时另验加密组合。使用不同输出名，只清理本次生成的产物。用 `node ./scripts/measure-artifacts.ts <HTML 路径...>` 复测未压缩 HTML 和物理资源字节，记录相同内容、锁文件、构建参数和工具版本。

实际产物测试分别断言 Preview 插件是否交付和页面是否创建 Worker；体积报告单列 Preview Bundle，不在其余插件中重复计数。[独立安装测试](../scripts/preview-installation.test.ts)从已生成的 Minimal HTML 安装编译目标及源码目标的插件包，执行真实 Worker 代码，导出后在新的离线页面重开。验收默认 Wiki 时还要在浏览器走完正文、编辑、预览、应用、导出和离线重开；自托管使用临时数据库验证单次启动读取、冲突以及离线导出。

## 测试组织

- [Vitest 配置](../vitest.config.ts)使用 `forks` 池按项目拆分：包内单元测试并行隔离运行，读写 `dist/` 的 `scripts/*.test.ts` 集成测试全局串行执行；跨包集成测试不要假设可并行执行。
- 包内测试与被测源码同名共置，例如 `foo.ts` 与 `foo.test.ts`。同包被测文件用 `./foo.ts` 直接导入，跨包协作者用包名或公开子路径。包入口的组合行为用 `index.test.ts`；横跨多个包的集成测试放 `scripts/*.test.ts`。
- [服务端 HTTP 测试](../apps/server/src/http.test.ts)使用回环端口和临时 SQLite 文件，覆盖导入、导出、写入条件和重开数据库。浏览器保存状态另见 [Wiki UI 测试](../plugins/wiki-ui/src/ui/server-save.test.ts)。
- 通过调用入口的返回值、错误或状态变化覆盖私有实现；可以直接测试独立的包内模块，不为测试扩大包公开 API。
- 只测试 lite-wiki 自己的行为，不为第三方库或平台 API 的固有行为单独写用例或断言。使用真实依赖的测试应能发现项目的配置、适配或集成回归。
- 测试文件不参与运行时架构依赖扫描，但不得声明为包 `exports`。不要在插件 `src/` 放 `.json`、`.css` 或 `.txt` 测试 fixture：构建资源收集会把它们打入 Bundle。
- 默认使用 Node 环境。只需要一份默认页面的测试可在文件顶部写 `// @vitest-environment jsdom`，由 Vitest 提供 DOM；用例仍负责卸载组件、清理 mock 和重置修改过的 DOM 状态。需要不同环境的用例按职责分文件，不因个别 DOM 用例切换同文件的 Node 测试。
- 需要独立页面、特定 URL 或新的浏览历史，或要重新解析 HTML 时，显式 `new JSDOM()` 自备宿主。两种方式都可按需用 [`dom-stubs.ts`](../scripts/lib/dom-stubs.ts) 补 `adoptedStyleSheets` 等缺失的 API。
