import { definePluginHtml } from '@lite-wiki/core'

// 仅用于本模块 CSS 自身定位的本地类名，不属于跨模块契约；外部用 Core 的归属标记定位节点。
const loadingClass = 'lite-wiki-loading'
const spinnerClass = 'lite-wiki-loading-spinner'

export default definePluginHtml(() => {
  const style = document.createElement('style')
  // language=css
  style.textContent = `
.${loadingClass} {
  position: fixed;
  inset: 0;
  width: auto;
  height: auto;
  margin: 0;
  padding: 0;
  border: 0;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  color-scheme: light dark;
  background: light-dark(#f8fafc, #111827);
  color: light-dark(#334155, #e2e8f0);
  font: 14px system-ui, sans-serif;
}

.${loadingClass}:where(:not([popover]), :popover-open) {
  display: flex;
}

@media (scripting: none) {
  .${loadingClass} {
    display: none;
  }
}

.${spinnerClass} {
  width: 28px;
  height: 28px;
  border: 3px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: lite-wiki-loading-spin 0.8s linear infinite;
}

@keyframes lite-wiki-loading-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .${spinnerClass} {
    animation: none;
  }
}

:root:has([data-lite-wiki-bootstrap-error], lw-runtime-error) .${loadingClass} {
  display: none;
}
`.trim()
  const element = document.createElement('div')
  element.classList.add(loadingClass)
  element.setAttribute('role', 'status')
  element.setAttribute('aria-live', 'polite')
  const spinner = document.createElement('span')
  spinner.className = spinnerClass
  spinner.setAttribute('aria-hidden', 'true')
  const label = document.createElement('span')
  label.textContent = 'Loading…'
  element.append(spinner, label)
  return [style, element]
})
