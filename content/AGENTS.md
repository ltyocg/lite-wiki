# content

随应用发布的内容，由 `scripts/` 的构建脚本转换为 Resource Bundle；不是运行时权威数据，不要在这里维护运行时状态。

- `documents.json`：发布的文档。
- `components/` 与 `components.manifest.json`：组件与样式，资源 id 由内容路径派生（`$:/components/<路径>`）。
- `assets/`：静态资源。
