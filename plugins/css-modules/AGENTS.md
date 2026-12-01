# AGENTS.md — CSS Modules

本包提供 CSS Module 服务，在 [`package.json`](package.json) 中用 `liteWiki.contentTypes` 将预览扩展类型 `text/x-css-module` 交给 [`css-handler.ts`](src/css-handler.ts)。

- 不带 `type` 导入 `.module.css` 走包装模块；包装模块用 `fields.cssModuleSource` 指向原始样式资源。纯源码生成放在 [`source.ts`](src/source.ts)，不要让 Build Host 或编译 handler 初始化活动的 CSS Module 实例。
- 带 `with { type: 'css' }` 的样式导入由 [Runtime](../../docs/subsystems/module-runtime.md#寻址与导入) 执行，不走 CSS Module 包装。
