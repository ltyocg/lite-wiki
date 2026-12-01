# AGENTS.md — 发布内容

这里只放随应用发布的内容，不维护浏览器运行时状态。构建从 [`documents.json`](documents.json) 收集文档，从 [`components.manifest.json`](components.manifest.json) 和 [`components/`](components/) 收集组件与样式，从 [`assets/`](assets/) 收集静态资源。

`documents.json` 的 `documents` 数组顺序会原样保留到产物。内容地址、文档层级、同级顺序和导入规则见 [Wiki Domain](../plugins/wiki-domain/AGENTS.md)；修改内容收集与产物结构看[应用构建约定](../scripts/AGENTS.md)。
