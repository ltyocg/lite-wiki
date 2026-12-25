import { definePluginLifecycle } from '@lite-wiki/core'

const loadingClass = 'lite-wiki-loading'
const spinnerClass = 'lite-wiki-loading-spinner'

// language=css
const loadingCss = `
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
  gap: 12px;
  color-scheme: light dark;
  background: light-dark(#fff, #161918);
  color: light-dark(#68736e, #9faea7);
  font: 14px system-ui, sans-serif;
}

.${loadingClass}:popover-open {
  display: flex;
}

.${spinnerClass} {
  width: 22px;
  height: 22px;
  border: 2px solid light-dark(#e2f1eb, #233c33);
  border-top-color: light-dark(#116e56, #82d9b9);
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

export default definePluginLifecycle({
  activate({ application, signal }) {
    const { document } = application
    // 加载层只存在于当前运行轮次，不能在无脚本页面中依赖 CSS 隐藏。
    const style = document.createElement('style')
    style.textContent = loadingCss
    const overlay = document.createElement('div')
    overlay.className = loadingClass
    overlay.setAttribute('popover', 'manual')
    overlay.setAttribute('role', 'status')
    overlay.setAttribute('aria-live', 'polite')
    const spinner = document.createElement('span')
    spinner.className = spinnerClass
    spinner.setAttribute('aria-hidden', 'true')
    const label = document.createElement('span')
    label.textContent = 'Loading…'
    overlay.append(spinner, label)
    const releaseOverlay = () => {
      overlay.remove()
      style.remove()
      signal.removeEventListener('abort', releaseOverlay)
    }
    signal.addEventListener('abort', releaseOverlay, { once: true })
    document.body.append(style, overlay)
    overlay.showPopover()
    application.onReady(releaseOverlay, { signal })
  }
})
