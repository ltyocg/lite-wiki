# AGENTS.md — 应用构建与集成测试

- [`build.ts`](build.ts) 是应用构建入口；默认插件和可选 Shell 由[内置插件目录](lib/first-party-plugin-catalog.ts)列出。组合或构建目标在这里处理，不下沉到平台和插件。
- [`build-lite-wiki.ts`](lib/build-lite-wiki.ts) 组装资源 Bundle 和 HTML，[`application-content.ts`](lib/application-content.ts) 收集 `content/`。变更 Manifest 或编译扩展校验时，分别查阅[插件系统](../docs/subsystems/plugin-system.md)和[预览编译](../docs/subsystems/preview.md)。
- 改运行时导入边界、插件地址或 HTML 输出时，分别检查[架构测试](architecture-boundaries.test.ts)、[地址测试](plugin-addresses.test.ts)或 [HTML 输出测试](html-output.test.ts)。集成用例布局和构建报告检查见[测试约定](../docs/testing.md)。
