# AGENTS.md — Minimal UI

独立的最小应用主界面；[`ui.ts`](src/ui.ts) 展示当前组合启用的插件，不依赖默认 Wiki UI。

保持挂载轻量。用 `ApplicationUIContext` 获取归属与停止信号，信号终止时移除自己的 DOM。
