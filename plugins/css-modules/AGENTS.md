# AGENTS.md — CSS Modules

本包提供 CSS Module 服务，在 [`package.json`](package.json) 中用 `liteWiki.contentTypes` 将 `text/css` 交给 [`css-handler.ts`](src/css-handler.ts)。

- `.module.css` 走包装模块；包装模块用 `fields.cssModuleSource` 指向原始样式资源。纯源码生成放在 [`source.ts`](src/source.ts)，不要让 Build Host 或编译 handler 初始化活动的 CSS Module 实例。
- 普通 CSS 的 `with { type: 'css' }` 由 [Runtime](../../docs/subsystems/module-runtime.md#寻址与导入) 执行，不走 CSS Module 包装。
