# AGENTS.md — 发布内容

这里只放随应用发布的内容，不维护浏览器运行时状态。构建从 [`documents.json`](documents.json) 收集文档，从 [`components/`](components/) 收集组件与样式，从 [`assets/`](assets/) 收集静态资源。

组件可在同目录放置同名预览文件，例如 `Callout.tsx` 对应 `Callout.preview.tsx`，`.jsx` 同理。构建将预览文件原文写入该组件的 `previewSource`，不将预览文件作为独立资源发布。

`documents.json` 的 `documents` 数组顺序会原样保留到产物。内容地址、文档层级、同级顺序和导入规则见 [Wiki Domain](../plugins/wiki-domain/AGENTS.md)；修改内容收集与产物结构看[应用构建约定](../scripts/AGENTS.md)。
