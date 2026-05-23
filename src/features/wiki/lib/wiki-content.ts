import type {TFunction} from 'i18next'
import type {LiteWikiContentType, LiteWikiDocument} from '../types.ts'

export const DEFAULT_CONTENT_TYPE: LiteWikiContentType = 'text/mdx'

export const CONTENT_TYPE_OPTIONS: Array<{value: LiteWikiContentType}> = [
  {value: 'text/mdx'},
  {value: 'text/jsx'},
  {value: 'text/markdown'},
  {value: 'text/html'},
  {value: 'text/plain'},
]

export function normalizeContentType(value: unknown): LiteWikiContentType {
  return CONTENT_TYPE_OPTIONS.some((option) => option.value === value)
    ? value as LiteWikiContentType
    : DEFAULT_CONTENT_TYPE
}

export function getContentTypeLabel(
  t: TFunction,
  contentType: LiteWikiContentType,
): string {
  if (contentType === 'text/plain') return t('contentTypePlain')
  if (contentType === 'text/html') return t('contentTypeHtml')
  if (contentType === 'text/jsx') return t('contentTypeJsx')
  if (contentType === 'text/markdown') return t('contentTypeMarkdown')
  return t('contentTypeMdx')
}

export function getEditorPlaceholder(
  t: TFunction,
  contentType: LiteWikiContentType,
): string {
  if (contentType === 'text/plain') return t('editorPlaceholderPlain')
  if (contentType === 'text/html') return t('editorPlaceholderHtml')
  if (contentType === 'text/jsx') return t('editorPlaceholderJsx')
  if (contentType === 'text/markdown') return t('editorPlaceholderMarkdown')
  return t('editorPlaceholderMdx')
}

export function getLoadingLabel(
  t: TFunction,
  contentType: LiteWikiContentType,
): string {
  if (contentType === 'text/jsx') return t('loadingJsxPreview')
  if (contentType === 'text/markdown') return t('loadingMarkdownPreview')
  if (contentType === 'text/mdx') return t('loadingMdxPreview')
  return t('loadingPreview')
}

export function normalizeTitle(title: string): string {
  return title.trim()
}

export function countCharacters(text: string): number {
  return [...text].length
}

export function getMonogram(title: string): string {
  const trimmedTitle = title.trim()
  if (trimmedTitle === '') return 'TW'
  return [...trimmedTitle].slice(0, 2).join('').toUpperCase()
}

export function getDocumentIcon(document: Pick<LiteWikiDocument, 'system' | 'title'>): string {
  if (document.system) return 'S'
  return getMonogram(document.title).slice(0, 1)
}

export function createInitialDraftBody(title: string, t: TFunction): string {
  return t('initialDraftBody', {title})
}
