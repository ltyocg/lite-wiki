import { applicationReadyEventName, type Plugin } from '@lite-wiki/core'

const loadingSelector = '#lite-wiki-loading'

const loadingPlugin = {
  id: '@lite-wiki/loading',
  version: '0.1.0',
  html: [
    {
      tagName: 'style',
      render(_context, element) {
        element.textContent = `
${loadingSelector} {
  position: fixed; inset: 0; z-index: 2147483647;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px;
  color-scheme: light dark; background: light-dark(#f8fafc, #111827); color: light-dark(#334155, #e2e8f0);
  font: 14px system-ui, sans-serif;
}
${loadingSelector} > span:first-child {
  width: 28px; height: 28px; border: 3px solid currentColor; border-right-color: transparent;
  border-radius: 50%; animation: lite-wiki-loading-spin 0.8s linear infinite;
}
@keyframes lite-wiki-loading-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { ${loadingSelector} > span:first-child { animation: none; } }
@media (scripting: none) { ${loadingSelector} { display: none; } }
body:has(> [data-lite-wiki-bootstrap-error], > [data-lite-wiki="runtime-error"]) ${loadingSelector} { display: none; }
`.trim()
      },
    },
    {
      tagName: 'div',
      render({ document }, element) {
        element.id = 'lite-wiki-loading'
        element.setAttribute('role', 'status')
        element.setAttribute('aria-live', 'polite')
        const spinner = document.createElement('span')
        spinner.setAttribute('aria-hidden', 'true')
        const label = document.createElement('span')
        label.textContent = 'Loading…'
        element.append(spinner, label)
      },
    },
  ],
  register(context) {
    // 运行时样式不带持久化标记，导出时会被清理，重新打开 HTML 仍显示 loading。
    const style = document.createElement('style')
    // body 提高选择器优先级，静态样式重新同步到末尾后也不会覆盖隐藏状态。
    style.textContent = `body ${loadingSelector} { display: none; }`
    context.registerEvent(applicationReadyEventName, () => document.body.append(style))
    context.signal.addEventListener('abort', () => style.remove(), { once: true })
  },
} satisfies Plugin

export default loadingPlugin
