# 开发验证与测试约定

## 验证矩阵

按受影响的行为选择检查；同时命中多项时合并执行。全局命令见[根约定](../AGENTS.md#命令与验证)。

| 改动范围                                 | 至少验证                                                                                   |
|------------------------------------------|--------------------------------------------------------------------------------------------|
| 仅文档或 `AGENTS.md`                     | 对改动文件执行 `pnpm fmt --check <路径>`，核对相对链接、锚点和命令；无须跑代码测试或构建。 |
| 类型、接口、模块边界或运行时             | `pnpm typecheck` 和完整的 `pnpm test`。                                                    |
| 构建链路、运行时、Worker、样式或页面渲染 | `pnpm build`。                                                                             |
| 构建链路或运行时体积                     | 另查[构建报告](#构建报告)。                                                                |

`pnpm test` 执行完整 Vitest 矩阵。开发时可用 `pnpm test <路径子串>` 运行子集，例如 `pnpm test scripts/architecture-boundaries.test.ts`；不要用子集代替矩阵要求的完整验证。插件独立检查和构建见[插件打包指南](cookbook/adding-a-plugin.md#3-检查并独立打包)。

## 测试组织

- [Vitest 配置](../vitest.config.ts)使用 `forks` 池，测试文件串行执行；不要假设测试可并行执行。
- 包内测试与被测源码同名共置，例如 `foo.ts` 与 `foo.test.ts`。同包被测文件用 `./foo.ts` 直接导入，跨包协作者用包名或公开子路径。包入口的组合行为用 `index.test.ts`；横跨多个包的集成测试放 `scripts/*.test.ts`。
- 测试文件不参与运行时架构依赖扫描，但不得声明为包 `exports`。不要在插件 `src/` 放 `.json`、`.css` 或 `.txt` 测试 fixture：构建资源收集会把它们打入 Bundle。
- DOM 测试显式 `new JSDOM()` 自备宿主，用 [`dom-stubs.ts`](../scripts/lib/dom-stubs.ts) 补 `adoptedStyleSheets`，不用 `@vitest-environment`。

## 构建报告

默认报告是 `dist/lite-wiki.build-report.json`；自定义产物名后查同名报告。比较 `performanceBudget.mode` 和 `limits` 一致的产物，关注 HTML、应用代码、vendor、Preview Worker、Preview Runtime 和重复资源数量。编译目标与源码目标的预算以[构建常量](../scripts/lib/performance-budget.ts)为准，不在文档另列数值。
