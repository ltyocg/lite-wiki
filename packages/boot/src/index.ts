import { startHtmlRuntime } from './runtime.ts'

try {
  startLiteWiki()
} catch (error) {
  renderBootstrapError(error)
}

function startLiteWiki(): void {
  const entryUrl = startHtmlRuntime()

  const entryScript = document.createElement('script')
  entryScript.type = 'module'
  entryScript.src = entryUrl
  document.body.appendChild(entryScript)
}

function renderBootstrapError(error: unknown): void {
  console.error(error)
  const pre = document.createElement('pre')
  pre.style.whiteSpace = 'pre-wrap'
  pre.style.fontFamily = 'ui-monospace, SFMono-Regular, Consolas, monospace'
  pre.textContent = error instanceof Error ? (error.stack ?? error.message) : String(error)
  document.body.appendChild(pre)
}
