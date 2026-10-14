import type {
  LiteWikiDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '../../plugins/wiki-domain/types.ts'
import LiteWiki from '../browser/runtime-module.ts'
import { HtmlManifestAdapter } from './resource-adapters.ts'

export function saveLiteWikiHtml(options: {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
  title?: string
}) {
  const title = options.title?.trim() || document.title || 'lite-wiki'
  const adapter = new HtmlManifestAdapter()
  const componentEntries = adapter.createManagedEntries({
    documents: options.documents,
    title,
    userComponents: options.userComponents,
    userStyles: options.userStyles,
    varFiles: LiteWiki.listFiles('lw://variable/'),
  })
  const serializedHtml = adapter.createHtmlDocument(componentEntries, title)
  const downloadUrl = URL.createObjectURL(new Blob([serializedHtml], { type: 'text/html' }))
  const anchor = document.createElement('a')

  anchor.href = downloadUrl
  anchor.download = `${sanitizeDownloadName(title)}.html`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(downloadUrl)
}

function sanitizeDownloadName(title: string): string {
  const sanitizedTitle = title.replace(/[\\/:*?"<>|]+/g, '-').trim()
  return sanitizedTitle === '' ? 'lite-wiki' : sanitizedTitle
}
