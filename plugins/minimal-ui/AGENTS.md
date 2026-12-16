# AGENTS.md — Minimal UI

独立的最小应用主界面；[`ui.ts`](src/ui.ts) 展示启用的插件，通过 Core 包管理器安装本地插件包并可下载当前 HTML，不依赖 Wiki UI 或 Preview。

保持挂载轻量。用 `ApplicationUIContext` 获取归属与停止信号，信号终止时移除自己的 DOM。
