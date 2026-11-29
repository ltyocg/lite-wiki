import type { ApplicationHost, ResourceStore } from '@lite-wiki/core'
import {
  commitDocumentWorkspaceMutation,
  createComponentPath,
  createComponentResourceId,
  createDocumentSlug,
  createLocalStylePath,
  createWikiEntityId,
  deleteDocumentFromWorkspace,
  type DocumentDropTarget,
  type FileDropTarget,
  insertDocumentInOrder,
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

export const contentTypes = ['text/markdown', 'text/mdx', 'text/tsx', 'text/jsx', 'text/css'] as const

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
  if (contentType === 'text/markdown' || contentType === 'text/mdx') return 'document'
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
  {
    documentId,
    updatedAt,
    drop,
    locale
  }: { documentId: string; updatedAt: string; drop?: DocumentDropTarget; locale?: string },
  t: Translate
): { wiki: WikiContent; page: LiteWikiEntity } {
  if (!title) throw new Error(t('titleRequired'))
  const fields = {
    title,
    source,
    updatedAt,
    createdAt: original?.createdAt ?? updatedAt,
    ...(original?.system ? { system: true } : {})
  }

  if (contentType === 'text/markdown' || contentType === 'text/mdx') {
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
      ...(old?.order !== undefined ? { order: old.order } : {}),
      parentId,
      slug,
      canonicalPath: ''
    }
    const nextDocuments =
      !old && drop
        ? insertDocumentInOrder(wiki.documents, document, drop, locale)
        : [...wiki.documents.filter((doc) => doc.id !== document.id), document]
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
  const fieldsWithPath = { ...fields, id, path, ...(original?.order !== undefined ? { order: original.order } : {}) }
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
  { drop, locale }: { drop?: DocumentDropTarget; locale: string }
): string {
  const wiki = readWikiContent(store.listResources())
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
      drop,
      locale
    },
    t
  )
  if (page.kind !== 'document' && page.id !== original?.id && store.get(page.id)) throw new Error(t('duplicateFile'))
  if (next !== wiki) syncWorkspaceResources(store, next)
  return page.id
}

function editSnapshot(page: LiteWikiEntity): string {
  const { order: _order, ...editable } = page
  return JSON.stringify(editable, Object.keys(editable).sort())
}

export function sameEditablePage(left: LiteWikiEntity, right: LiteWikiEntity): boolean {
  return editSnapshot(left) === editSnapshot(right)
}

export function moveFile(store: ResourceStore, sourcePath: string, drop: FileDropTarget, locale: string, t: Translate) {
  const previous = readWikiContent(store.listResources())
  const result = moveFileInWorkspace({ wiki: previous, sourcePath, drop, locale, updatedAt: new Date().toISOString() })
  if (!result) return
  for (const [from, to] of result.pathChanges) {
    if (store.get(createComponentResourceId(to))) throw new Error(t('duplicateFile'))
    if (store.getResourceVersions(createComponentResourceId(from)).some(({ readonly }) => readonly)) {
      throw new Error(t('fileMoveReadonly', { path: from }))
    }
  }
  syncWorkspaceResources(store, result.wiki)
  return { ...result, previous }
}

export function moveDocument(
  store: ResourceStore,
  sourceId: string,
  drop: DocumentDropTarget,
  locale: string
): LiteWikiDocument | undefined {
  const wiki = readWikiContent(store.listResources())
  const result = moveDocumentInWorkspace({ ...wiki, sourceId, drop, locale, updatedAt: new Date().toISOString() })
  if (!result) return
  syncWorkspaceResources(store, { ...wiki, ...result })
  return result.documents.find(({ id }) => id === sourceId)
}

export function deletePage(store: ResourceStore, entity: LiteWikiEntity): void {
  if (entity.kind === 'document') {
    deleteDocumentFromWorkspace(readWikiContent(store.listResources()).documents, entity.id)
  }
  store.deleteResource(entity.id)
}
