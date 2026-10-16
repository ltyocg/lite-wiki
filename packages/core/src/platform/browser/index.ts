import { systemMainPath } from '../../kernel/application.ts'
import { pruneHtmlRuntimeNodes } from '../html.ts'
import { startHtmlRuntime } from './html-runtime-loader.ts'

pruneHtmlRuntimeNodes(document)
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

function renderBootstrapError(error: unknown): void {
  console.error(error)
  const pre = document.createElement('pre')
  pre.style.whiteSpace = 'pre-wrap'
  pre.style.fontFamily = 'ui-monospace, SFMono-Regular, Consolas, monospace'
  pre.textContent = error instanceof Error ? (error.stack ?? error.message) : String(error)
  document.body.appendChild(pre)
}
