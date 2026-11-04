import { definePluginHtml } from '@lite-wiki/core'

// 仅用于本模块 CSS 自身定位的本地类名，不属于跨模块契约；外部用 Core 的归属标记定位节点。
const loadingClass = 'lite-wiki-loading'

export default definePluginHtml(() => {
  const style = document.createElement('style')
  // language=css
  style.textContent = `
.${loadingClass} {
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  color-scheme: light dark;
  background: light-dark(#f8fafc, #111827);
  color: light-dark(#334155, #e2e8f0);
  font: 14px system-ui, sans-serif;
}

.${loadingClass} > span:first-child {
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
  .${loadingClass} > span:first-child {
    animation: none;
  }
}

body:has(> [data-lite-wiki-bootstrap-error], > [data-lite-wiki="runtime-error"]) .${loadingClass} {
  display: none;
}
`.trim()
  const element = document.createElement('div')
  element.classList.add(loadingClass)
  element.setAttribute('role', 'status')
  element.setAttribute('aria-live', 'polite')
  const spinner = document.createElement('span')
  spinner.setAttribute('aria-hidden', 'true')
  const label = document.createElement('span')
  label.textContent = 'Loading…'
  element.append(spinner, label)
  // 禁用脚本时用 noscript 样式隐藏覆盖层，不依赖 scripting media query 的支持度；
  // 启用脚本时 noscript 内容是 raw text，样式不生效，由 activate 后的 adoptedStyleSheets 接管隐藏。
  const noscriptHide = document.createElement('noscript')
  const hideStyle = document.createElement('style')
  hideStyle.textContent = `.${loadingClass} { display: none; }`
  noscriptHide.append(hideStyle)
  return [style, element, noscriptHide]
})
