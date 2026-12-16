import type { ResourceStore, Translate } from '@lite-wiki/core'
import {
  createWikiEntityId,
  deleteDocumentFromWorkspace,
  DOCUMENT_CONTENT_TYPE_OPTIONS,
  type DocumentDropTarget,
  type FileDropTarget,
  isDocumentContentType,
  type LiteWikiDocument,
  type LiteWikiEntity,
  type LiteWikiEntityContentType,
  moveDocumentInWorkspace,
  moveFileInWorkspace,
  readWikiContent,
  syncWorkspaceResources
} from '@lite-wiki/wiki-domain/helpers'
import { type PageDraft, planPageEdit } from '@lite-wiki/wiki-domain/page-edit'

export type { Translate } from '@lite-wiki/core'

export const contentTypes: readonly LiteWikiEntityContentType[] = [
  ...DOCUMENT_CONTENT_TYPE_OPTIONS.map(({ value }) => value),
  'text/tsx',
  'text/jsx',
  'text/css'
]

export function readPageDraft(form: FormData, draft: PageDraft): PageDraft {
  return {
    contentType: form.get('format') as LiteWikiEntityContentType,
    title: String(form.get('title') ?? '').trim(),
    parentId: draft.parentId,
    source: String(form.get('source') ?? ''),
    previewSource: String(form.get('preview') ?? draft.previewSource)
  }
}

export function entityKind(contentType: LiteWikiEntityContentType): LiteWikiEntity['kind'] {
  if (isDocumentContentType(contentType)) return 'document'
  return contentType === 'text/css' ? 'style' : 'component'
}

export function entityPath(entity: LiteWikiEntity): string {
  return entity.kind === 'document' ? entity.canonicalPath : entity.path
}

export function formatError(error: unknown, t: Translate): string {
  if (error instanceof Error) {
    const diagnostic = error as Error & { translationKey?: string; values?: Record<string, string | number> }
    return diagnostic.translationKey
      ? t(diagnostic.translationKey, { ...diagnostic.values, defaultValue: error.message })
      : error.message
  }
  return String(error)
}

export function savePage(
  store: ResourceStore,
  original: LiteWikiEntity | null,
  draft: PageDraft,
  t: Translate,
  drop?: DocumentDropTarget
): string {
  const wiki = readWikiContent(store)
  let current = original
  if (original) {
    const saved = [...wiki.documents, ...wiki.userComponents, ...wiki.userStyles].find(({ id }) => id === original.id)
    if (!saved || !sameEditablePage(saved, original)) throw new Error(t('pageChanged'))
    current = saved
  }
  const { wiki: next, page } = planPageEdit(wiki, current, draft, {
    documentId: original?.id ?? createWikiEntityId(),
    updatedAt: new Date().toISOString(),
    drop
  })
  if (next !== wiki) syncWorkspaceResources(store, wiki, next)
  return page.id
}

export function sameEditablePage(left: LiteWikiEntity, right: LiteWikiEntity): boolean {
  if (left === right) return true
  if (
    left.id !== right.id ||
    left.kind !== right.kind ||
    left.contentType !== right.contentType ||
    left.title !== right.title ||
    left.source !== right.source ||
    left.createdAt !== right.createdAt ||
    left.updatedAt !== right.updatedAt
  ) {
    return false
  }
  if (left.kind === 'document' && right.kind === 'document') {
    return left.parentId === right.parentId && left.slug === right.slug && left.canonicalPath === right.canonicalPath
  }
  if (left.kind === 'component' && right.kind === 'component') {
    return left.path === right.path && left.previewSource === right.previewSource
  }
  if (left.kind === 'style' && right.kind === 'style') {
    return left.path === right.path
  }
  return false
}

export function moveFile(store: ResourceStore, sourcePath: string, drop: FileDropTarget, locale: string) {
  const previous = readWikiContent(store)
  const result = moveFileInWorkspace({ wiki: previous, sourcePath, drop, locale, updatedAt: new Date().toISOString() })
  if (!result) return
  syncWorkspaceResources(store, previous, result.wiki)
  return { ...result, previous }
}

export function moveDocument(
  store: ResourceStore,
  sourceId: string,
  drop: DocumentDropTarget
): LiteWikiDocument | undefined {
  const wiki = readWikiContent(store)
  const result = moveDocumentInWorkspace({ ...wiki, sourceId, drop, updatedAt: new Date().toISOString() })
  if (!result) return
  syncWorkspaceResources(store, wiki, { ...wiki, ...result })
  return result.documents.find(({ id }) => id === sourceId)
}

export function deletePage(store: ResourceStore, entity: LiteWikiEntity): void {
  if (entity.kind === 'document') deleteDocumentFromWorkspace(readWikiContent(store).documents, entity.id)
  store.deleteResource(entity.id)
}
