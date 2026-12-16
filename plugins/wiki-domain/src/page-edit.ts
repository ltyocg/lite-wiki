import { createDocumentSlug } from './document-paths.ts'
import {
  commitDocumentWorkspaceMutation,
  type DocumentDropTarget,
  insertDocumentInOrder
} from './document-workspace.ts'
import { createWikiDomainError } from './domain-errors.ts'
import type { LiteWikiDocument, LiteWikiEntity } from './local-store.ts'
import { renameComponentResourceReferences } from './resource-rename.ts'
import { isDocumentContentType, type LiteWikiEntityContentType } from './wiki-content.ts'
import { createComponentPath, createComponentResourceId, createLocalStylePath } from './wiki-paths.ts'
import type { WikiContent } from './wiki-storage.ts'

export type PageDraft = {
  contentType: LiteWikiEntityContentType
  title: string
  parentId: string | null
  source: string
  previewSource: string
}

/** 生成候选内容快照；实时预览直接读取它，保存时才提交到 Store。 */
export function planPageEdit(
  wiki: WikiContent,
  original: LiteWikiEntity | null,
  { contentType, title, parentId: draftParentId, source, previewSource }: PageDraft,
  { documentId, updatedAt, drop }: { documentId: string; updatedAt: string; drop?: DocumentDropTarget }
): { wiki: WikiContent; page: LiteWikiEntity } {
  if (!title) throw createWikiDomainError('Enter a title or file path.', 'titleRequired')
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
      throw createWikiDomainError('A document with this title already exists under this parent.', 'duplicateDocument')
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
    throw createWikiDomainError('File extension does not match its content type.', 'fileExtension', {
      extension: contentType === 'text/jsx' ? '.jsx' : '.tsx'
    })
  }
  const id = createComponentResourceId(path)
  if (id !== original?.id && [...wiki.userComponents, ...wiki.userStyles].some((item) => item.id === id))
    throw createWikiDomainError('A file with this path already exists.', 'duplicateFile')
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
