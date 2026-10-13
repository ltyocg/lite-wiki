import type {TFunction} from 'i18next'
import type {
  EditorState,
  LiteWikiDocument,
  LiteWikiDocumentContentType,
  LiteWikiEntity,
  LiteWikiEntityContentType,
  LiteWikiUserComponentContentType,
  LiteWikiUserStyleContentType
} from '../../features/wiki/types.ts'

export const DEFAULT_DOCUMENT_CONTENT_TYPE: LiteWikiDocumentContentType = 'text/mdx'
export const DEFAULT_COMPONENT_CONTENT_TYPE: LiteWikiUserComponentContentType = 'text/tsx'
export const DEFAULT_STYLE_CONTENT_TYPE: LiteWikiUserStyleContentType = 'text/css'

export const DOCUMENT_CONTENT_TYPE_OPTIONS: Array<{ value: LiteWikiDocumentContentType }> = [
  { value: 'text/markdown' },
  { value: 'text/mdx' },
]

export const COMPONENT_CONTENT_TYPE_OPTIONS: Array<{ value: LiteWikiUserComponentContentType }> = [
  { value: 'text/jsx' },
  { value: 'text/tsx' },
]

export const STYLE_CONTENT_TYPE_OPTIONS: Array<{ value: LiteWikiUserStyleContentType }> = [{ value: 'text/css' }]

export function normalizeDocumentContentType(value: unknown): LiteWikiDocumentContentType {
  return DOCUMENT_CONTENT_TYPE_OPTIONS.some((option) => option.value === value)
    ? (value as LiteWikiDocumentContentType)
    : DEFAULT_DOCUMENT_CONTENT_TYPE
}

export function normalizeComponentContentType(value: unknown): LiteWikiUserComponentContentType {
  return COMPONENT_CONTENT_TYPE_OPTIONS.some((option) => option.value === value)
    ? (value as LiteWikiUserComponentContentType)
    : DEFAULT_COMPONENT_CONTENT_TYPE
}

export function getComponentContentTypeExtension(contentType: LiteWikiUserComponentContentType): '.jsx' | '.tsx' {
  return contentType === 'text/jsx' ? '.jsx' : '.tsx'
}

export function getComponentContentTypeFromExtension(extension: '.jsx' | '.tsx'): LiteWikiUserComponentContentType {
  return extension === '.jsx' ? 'text/jsx' : 'text/tsx'
}

export function normalizeStyleContentType(value: unknown): LiteWikiUserStyleContentType {
  return STYLE_CONTENT_TYPE_OPTIONS.some((option) => option.value === value)
    ? (value as LiteWikiUserStyleContentType)
    : DEFAULT_STYLE_CONTENT_TYPE
}

export function getContentTypeOptions(editorState: Pick<EditorState, 'kind'>) {
  if (editorState.kind === 'component') return COMPONENT_CONTENT_TYPE_OPTIONS
  if (editorState.kind === 'style') return STYLE_CONTENT_TYPE_OPTIONS
  return DOCUMENT_CONTENT_TYPE_OPTIONS
}

export function getContentTypeLabel(t: TFunction, contentType: LiteWikiEntityContentType): string {
  if (contentType === 'text/markdown') return t('contentTypeMarkdown')
  if (contentType === 'text/css') return t('contentTypeCss')
  if (contentType === 'text/jsx') return t('contentTypeJsx')
  if (contentType === 'text/tsx') return t('contentTypeTsx')
  return t('contentTypeMdx')
}

export function getEditorPlaceholder(t: TFunction, contentType: LiteWikiEntityContentType): string {
  if (contentType === 'text/markdown') return t('editorPlaceholderMarkdown')
  if (contentType === 'text/css') return t('editorPlaceholderCss')
  if (contentType === 'text/jsx') return t('editorPlaceholderJsx')
  if (contentType === 'text/tsx') return t('editorPlaceholderTsx')
  return t('editorPlaceholderMdx')
}

export function getLoadingLabel(t: TFunction, contentType: LiteWikiEntityContentType): string {
  if (contentType === 'text/markdown') return t('loadingMarkdownPreview')
  if (contentType === 'text/css') return t('loadingCssPreview')
  if (contentType === 'text/jsx') return t('loadingJsxPreview')
  if (contentType === 'text/tsx') return t('loadingTsxPreview')
  return t('loadingMdxPreview')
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

export function getEntityIcon(entity: Pick<LiteWikiEntity, 'kind' | 'system' | 'title'>): string {
  if (entity.system) return 'S'
  if (entity.kind === 'style') return 'C'
  if (entity.kind === 'component') return 'C'
  return getMonogram(entity.title).slice(0, 1)
}

export function getDocumentIcon(document: Pick<LiteWikiDocument, 'system' | 'title'>): string {
  if (document.system) return 'S'
  return getMonogram(document.title).slice(0, 1)
}

export function createInitialDraftBody(title: string, t: TFunction): string {
  return t('initialDraftBody', { title })
}
