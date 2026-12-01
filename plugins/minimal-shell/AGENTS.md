# AGENTS.md — Minimal Shell

独立的最小 Application Shell；[`layout.ts`](src/layout.ts) 展示当前组合启用的插件，不依赖默认 Wiki Shell。

保持挂载轻量。用 `ApplicationShellContext` 获取归属与停止信号，信号终止时移除自己的 DOM。
