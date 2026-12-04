# AGENTS.md — 自托管服务

- 独立的 Node 应用宿主，负责 CLI、HTTP、SQLite 和 HTML 导入。只通过 Core 和 Wiki Domain 的公开入口复用资源及领域规则。浏览器、Worker 和插件不反向导入本包。
- 更改 HTTP、启动标记或数据边界时，同步更新[服务端契约](../../docs/subsystems/self-hosted.md)；命令和部署验证见[自托管指南](../../docs/cookbook/self-hosting.md)。
