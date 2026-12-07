import type { ApplicationHost, ResourceStore } from '@lite-wiki/core'
import {
  commitDocumentWorkspaceMutation,
  createComponentPath,
  createComponentResourceId,
  createDocumentSlug,
  createLocalStylePath,
  createWikiEntityId,
  deleteDocumentFromWorkspace,
  DOCUMENT_CONTENT_TYPE_OPTIONS,
  type DocumentDropTarget,
  type FileDropTarget,
  insertDocumentInOrder,
  isDocumentContentType,
  type LiteWikiDocument,
  type LiteWikiEntity,
  type LiteWikiEntityContentType,
  moveDocumentInWorkspace,
  moveFileInWorkspace,
  readWikiContent,
  renameComponentResourceReferences,
  syncWorkspaceResources,
  type WikiContent
} from '@lite-wiki/wiki-domain/helpers'

export type Translate = ReturnType<ApplicationHost['localization']['getFixedT']>

export const contentTypes: readonly LiteWikiEntityContentType[] = [
  ...DOCUMENT_CONTENT_TYPE_OPTIONS.map(({ value }) => value),
  'text/tsx',
  'text/jsx',
  'text/css'
]

export type PageDraft = {
  contentType: LiteWikiEntityContentType
  title: string
  parentId: string | null
  source: string
  previewSource: string
}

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

export function planPageEdit(
  wiki: WikiContent,
  original: LiteWikiEntity | null,
  { contentType, title, parentId: draftParentId, source, previewSource }: PageDraft,
  { documentId, updatedAt, drop }: { documentId: string; updatedAt: string; drop?: DocumentDropTarget },
  t: Translate
): { wiki: WikiContent; page: LiteWikiEntity } {
  if (!title) throw new Error(t('titleRequired'))
  const fields = {
    title,
    source,
    updatedAt,
    createdAt: original?.createdAt ?? updatedAt
  }

  if (isDocumentContentType(contentType)) {
    const old = original?.kind === 'document' ? original : null
    const parentId = old ? old.parentId : draftParentId
    if (old?.title === title && old.contentType === contentType && old.source === source) return { wiki, page: old }
    const slug = old?.title === title ? old.slug : createDocumentSlug(title)
    if (wiki.documents.some((doc) => doc.id !== old?.id && doc.parentId === parentId && doc.slug === slug)) {
      throw new Error(t('duplicateDocument'))
    }
    const document: LiteWikiDocument = {
      ...fields,
      id: old?.id ?? documentId,
      kind: 'document',
      contentType,
      parentId,
      slug,
      canonicalPath: ''
    }
    const nextDocuments = old
      ? wiki.documents.map((doc) => (doc.id === old.id ? document : doc))
      : insertDocumentInOrder(wiki.documents, document, drop)
    const { documents, userComponents } = commitDocumentWorkspaceMutation({
      nextDocuments,
      previousDocuments: wiki.documents,
      updatedAt,
      userComponents: wiki.userComponents
    })
    return { wiki: { ...wiki, documents, userComponents }, page: documents.find(({ id }) => id === document.id)! }
  }

  const path = contentType === 'text/css' ? createLocalStylePath(title) : createComponentPath(title)
  if (contentType !== 'text/css' && !path.toLowerCase().endsWith(contentType === 'text/jsx' ? '.jsx' : '.tsx')) {
    throw new Error(t('fileExtension', { extension: contentType === 'text/jsx' ? '.jsx' : '.tsx' }))
  }
  const id = createComponentResourceId(path)
  if (id !== original?.id && [...wiki.userComponents, ...wiki.userStyles].some((item) => item.id === id))
    throw new Error(t('duplicateFile'))
  if (
    id === original?.id &&
    original.contentType === contentType &&
    original.source === source &&
    (original.kind !== 'component' || original.previewSource === previewSource)
  )
    return { wiki, page: original }
  const order = original && original.kind !== 'document' ? original.order : undefined
  const fieldsWithPath = { ...fields, id, path, ...(order !== undefined ? { order } : {}) }
  const file =
    contentType === 'text/css'
      ? { ...fieldsWithPath, contentType, kind: 'style' as const }
      : { ...fieldsWithPath, contentType, previewSource, kind: 'component' as const }
  const next = { ...wiki }
  if (file.kind === 'style') next.userStyles = [...wiki.userStyles.filter((style) => style.id !== original?.id), file]
  else next.userComponents = [...wiki.userComponents.filter((component) => component.id !== original?.id), file]
  const renamed =
    original && original.kind !== 'document' && original.path !== path
      ? renameComponentResourceReferences({
          documents: next.documents,
          userComponents: next.userComponents,
          pathChanges: new Map([[original.path, path]])
        })
      : null
  return { wiki: { ...next, ...renamed }, page: renamed?.userComponents.find((item) => item.id === id) ?? file }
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
  const { wiki: next, page } = planPageEdit(
    wiki,
    current,
    draft,
    {
      documentId: original?.id ?? createWikiEntityId(),
      updatedAt: new Date().toISOString(),
      drop
    },
    t
  )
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
