import { startHtmlRuntime } from './runtime.ts'

void startLiteWiki().catch(renderBootstrapError)

async function startLiteWiki(): Promise<void> {
  await startHtmlRuntime()
}

function renderBootstrapError(error: unknown): void {
  console.error(error)
  const pre = document.createElement('pre')
  pre.style.whiteSpace = 'pre-wrap'
  pre.style.fontFamily = 'ui-monospace, SFMono-Regular, Consolas, monospace'
  pre.textContent = error instanceof Error ? (error.stack ?? error.message) : String(error)
  document.body.appendChild(pre)
}
