import type { ApplicationResourceEntry } from '../../kernel/application-types.ts'
import { HtmlApplicationResourcesAdapter } from './resource-adapters.ts'

export function saveApplicationHtml(options: { entries: readonly ApplicationResourceEntry[]; title?: string }) {
  const title = options.title?.trim() || document.title || 'lite-wiki'
  const adapter = new HtmlApplicationResourcesAdapter()
  const serializedHtml = adapter.createHtmlDocument(options.entries, title)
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
