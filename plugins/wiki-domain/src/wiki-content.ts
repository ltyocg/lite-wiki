export type ContentLabelTranslate = (key: string) => string

export type LiteWikiDocumentContentType = 'text/markdown' | 'text/mdx' | 'text/plain'
export type LiteWikiUserComponentContentType = 'text/jsx' | 'text/tsx'
export type LiteWikiUserStyleContentType = 'text/css'
export type LiteWikiEntityContentType =
  | LiteWikiDocumentContentType
  | LiteWikiUserComponentContentType
  | LiteWikiUserStyleContentType

export const DOCUMENT_CONTENT_TYPE_OPTIONS: Array<{ value: LiteWikiDocumentContentType }> = [
  { value: 'text/markdown' },
  { value: 'text/mdx' },
  { value: 'text/plain' }
]

export function isDocumentContentType(value: unknown): value is LiteWikiDocumentContentType {
  return DOCUMENT_CONTENT_TYPE_OPTIONS.some((option) => option.value === value)
}

export function getContentTypeLabel(t: ContentLabelTranslate, contentType: LiteWikiEntityContentType): string {
  if (contentType === 'text/markdown') return t('@lite-wiki/wiki-domain:contentTypeMarkdown')
  if (contentType === 'text/plain') return t('@lite-wiki/wiki-domain:contentTypePlainText')
  if (contentType === 'text/css') return t('@lite-wiki/wiki-domain:contentTypeCss')
  if (contentType === 'text/jsx') return t('@lite-wiki/wiki-domain:contentTypeJsx')
  if (contentType === 'text/tsx') return t('@lite-wiki/wiki-domain:contentTypeTsx')
  return t('@lite-wiki/wiki-domain:contentTypeMdx')
}

export function normalizeTitle(title: string): string {
  return title.trim()
}
