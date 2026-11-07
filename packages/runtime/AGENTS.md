# packages/runtime

Boot 和 Core 共用的模块运行时和启动桥接协议，只接收已整理的最小资源目录，不解释快照、Bundle 或资源版本。

## 边界

- Runtime 不依赖 Boot、Core、插件或构建脚本。
- Runtime 只使用调用方（Boot）提供的模块别名，不按 Core 或插件目录推导公开路径。
- `resolver` 导入属性 key 是协议保留 key，由 Runtime 剥离后再进入模块图。

## 执行语义

- text/css 资源以 `with { type: 'css' }` 导入时由 Runtime 作为样式表模块执行：默认导出构造样式表，同一资源始终复用同一对象，文本热更新原地 replaceSync 不失效使用方。
- 样式表挂载由使用方以 `document.adoptedStyleSheets` 承接（原生 CSS Module 语义）；不绑定默认导出的裸副作用导入拿不到样式表引用，自然无作用。
- `with { type: 'text' }` 仍读取原始文本；`.module.css` 走 CSS Module 包装模块。
