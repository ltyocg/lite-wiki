import { systemMainPath } from '../../kernel/index.ts'
import { startHtmlRuntime } from './html-runtime-loader.ts'

const bootstrapScriptSelector = 'script[data-lite-wiki-bootstrap][type="module"]'

resetHtml()
startLiteWiki().catch(renderBootstrapError)

async function startLiteWiki(): Promise<void> {
  const { componentUrls } = await startHtmlRuntime()
  const entryUrl = componentUrls[systemMainPath]
  if (!entryUrl) throw new Error(`未找到入口模块 ${systemMainPath}`)

  const entryScript = document.createElement('script')
  entryScript.type = 'module'
  entryScript.src = entryUrl
  document.body.appendChild(entryScript)
}

function resetHtml(): void {
  const titleElement = document.head.querySelector('title')
  if (titleElement) {
    let nextHeadSibling = titleElement.nextSibling
    while (nextHeadSibling) {
      const nodeToRemove = nextHeadSibling
      nextHeadSibling = nextHeadSibling.nextSibling
      titleElement.parentNode?.removeChild(nodeToRemove)
    }
  }

  const bootstrapScriptElement = document.body.querySelector(bootstrapScriptSelector)
  if (!(bootstrapScriptElement instanceof HTMLScriptElement) || bootstrapScriptElement.src !== '') return
  let nextSibling = bootstrapScriptElement.nextSibling
  while (nextSibling) {
    const nodeToRemove = nextSibling
    nextSibling = nextSibling.nextSibling
    bootstrapScriptElement.parentNode?.removeChild(nodeToRemove)
  }
}

function renderBootstrapError(error: unknown): void {
  console.error(error)
  const pre = document.createElement('pre')
  pre.style.whiteSpace = 'pre-wrap'
  pre.style.fontFamily = 'ui-monospace, SFMono-Regular, Consolas, monospace'
  pre.textContent = error instanceof Error ? (error.stack ?? error.message) : String(error)
  document.body.appendChild(pre)
}
