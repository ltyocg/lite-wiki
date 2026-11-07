# scripts

应用构建、Manifest、内容收集和测试脚本。

## 职责

- `build.ts`：应用组装构建——真实构建、HTML 输出、Bundle 与 Manifest 生成、`content/` 内容收集转换为 Resource Bundle。
- 跨包集成测试：真实构建、HTML 输出、应用热更新、插件 CLI、仓库级结构（`architecture-boundaries.test.ts` 扫描依赖边界、`plugin-addresses.test.ts` 校验插件地址）。
- `lib/`：构建与测试共享的辅助模块（`dom-stubs.ts` 提供 jsdom 缺失的 `adoptedStyleSheets` 桩）。

## 约定

- 被测主体横跨多个包的集成测试放 `scripts/*.test.ts`；单包测试与被测源码同名共置。
- 构建链路或运行时体积有变化时，检查 `dist/lite-wiki.build-report.json`，关注 HTML、应用代码、vendor、Preview Worker、Preview Runtime 和重复资源数量。
- 应用组装构建负责校验插件 `importResolvers`/`contentTypes` 的命名 pattern 与跨插件重名、`dependencyResolver` 的跨插件唯一。
