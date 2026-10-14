import type { ResourceStore } from '../../kernel/resources/resource-types.ts'
import type {
  LiteWikiDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '../../plugins/wiki-domain/types.ts'
import { HtmlApplicationResourcesAdapter } from './resource-adapters.ts'

export function saveLiteWikiHtml(
  options: {
    documents: LiteWikiDocument[]
    userComponents: LiteWikiUserComponentEntity[]
    userStyles: LiteWikiUserStyleEntity[]
    title?: string
  },
  resourceStore: ResourceStore,
) {
  const title = options.title?.trim() || document.title || 'lite-wiki'
  const adapter = new HtmlApplicationResourcesAdapter()
  const componentEntries = adapter.createManagedEntries({
    documents: options.documents,
    title,
    userComponents: options.userComponents,
    userStyles: options.userStyles,
    varFiles: listVariableResources(resourceStore),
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

function listVariableResources(resourceStore: ResourceStore) {
  return resourceStore.list({ prefix: 'lw://resource/' }).flatMap((metadata) => {
    if (metadata.attributes.resourceType !== 'variable') return []
    const content = resourceStore.read(metadata.address)
    if (!content || content.kind !== 'text') return []
    return [
      {
        attributes: metadata.attributes,
        path: metadata.address.canonicalUri,
        text: content.text,
        type: content.mimeType,
      },
    ]
  })
}

function sanitizeDownloadName(title: string): string {
  const sanitizedTitle = title.replace(/[\\/:*?"<>|]+/g, '-').trim()
  return sanitizedTitle === '' ? 'lite-wiki' : sanitizedTitle
}
