# AGENTS.md — CSS Modules

本包提供 CSS Module 服务。[`content-modules.ts`](src/content-modules.ts) 为路径以 `.module.css` 结尾的 `text/css` 内容提供编译函数。

- 不带 `type` 导入 `.module.css` 走包装模块；构建产物用 `fields.cssModuleSource` 指向原始样式资源。内容编译入口只生成包装模块源码，不依赖运行时的 DOM 实现。
- 带 `with { type: 'css' }` 的样式导入由 [Runtime](../../docs/subsystems/module-runtime.md#寻址与导入) 执行，不走 CSS Module 包装。
- 支持范围和范围之外写法的行为见 [CSS Modules](../../docs/subsystems/css-modules.md)；改动编译规则时同步更新该页。
