import LiteWiki from 'lw://system/runtime/lite-wiki.js'
import type {LiteWikiDocument, LiteWikiUserComponentEntity, LiteWikiUserStyleEntity} from '../features/wiki/types.ts'
import {componentsStoreClassName, readComponentStoreEntries, replaceManagedComponentStoreEntries, serializeComponentStoreEntries} from './local-store.ts'

const bootstrapScriptClassName = 'lite-wiki:bootstrap'

export function downloadLiteWikiHtml(options: {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
  title?: string
}) {
  const title = options.title?.trim() || document.title || 'lite-wiki'
  const componentEntries = replaceManagedComponentStoreEntries(readComponentStoreEntries(), {
    documents: options.documents,
    userComponents: options.userComponents,
    userStyles: options.userStyles,
    varFiles: LiteWiki.listFiles('lw://variable/'),
  })
  const serializedHtml = buildSavedHtmlDocument(componentEntries, title)
  const downloadUrl = URL.createObjectURL(new Blob([serializedHtml], { type: 'text/html' }))
  const anchor = document.createElement('a')

  anchor.href = downloadUrl
  anchor.download = `${sanitizeDownloadName(title)}.html`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(downloadUrl)
}

function buildSavedHtmlDocument(componentEntries: ReturnType<typeof readComponentStoreEntries>, title: string) {
  const nextDocumentElement = document.documentElement.cloneNode(true) as HTMLHtmlElement

  pruneRuntimeNodes(nextDocumentElement)

  const titleElement = nextDocumentElement.querySelector('head > title')
  if (titleElement) {
    titleElement.textContent = title
  }

  const componentStoreScript = nextDocumentElement.querySelector(
    createScriptSelector(componentsStoreClassName, 'application/json'),
  )
  if (!(componentStoreScript instanceof HTMLScriptElement)) {
    throw new Error('未找到 LiteWiki 组件仓库脚本，无法导出当前页面。')
  }
  componentStoreScript.textContent = serializeComponentStoreEntries(componentEntries)

  return `<!DOCTYPE html>\n${nextDocumentElement.outerHTML}`
}

function pruneRuntimeNodes(documentElement: HTMLHtmlElement) {
  const titleElement = documentElement.querySelector('head > title')
  if (titleElement) {
    let nextSibling = titleElement.nextSibling
    while (nextSibling) {
      const nodeToRemove = nextSibling
      nextSibling = nextSibling.nextSibling
      nodeToRemove.parentNode?.removeChild(nodeToRemove)
    }
  }

  const bootstrapScriptElement = documentElement.querySelector(createScriptSelector(bootstrapScriptClassName, 'module'))
  if (!(bootstrapScriptElement instanceof HTMLScriptElement)) return

  let nextSibling = bootstrapScriptElement.nextSibling
  while (nextSibling) {
    const nodeToRemove = nextSibling
    nextSibling = nextSibling.nextSibling
    nodeToRemove.parentNode?.removeChild(nodeToRemove)
  }
}

function createScriptSelector(className: string, type: string): string {
  return `script.${CSS.escape(className)}[type="${type}"]`
}

function sanitizeDownloadName(title: string): string {
  const sanitizedTitle = title.replace(/[\\/:*?"<>|]+/g, '-').trim()
  return sanitizedTitle === '' ? 'lite-wiki' : sanitizedTitle
}
