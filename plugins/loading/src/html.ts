import type { PluginHtmlContribution } from '@lite-wiki/core'

const loadingSelector = '#lite-wiki-loading'

export default [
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
] satisfies readonly PluginHtmlContribution[]
