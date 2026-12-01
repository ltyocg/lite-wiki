import { buildDocumentCanonicalPathMap, getDocumentDescendantIds } from './document-model.ts'
import { renameDocumentReferencesInWorkspace } from './document-rename.ts'
import { createWikiDomainError } from './domain-errors.ts'
import { updateEntities, updateEntity } from './entity-updates.ts'
import type { LiteWikiDocument, LiteWikiUserComponentEntity } from './local-store.ts'

const documentContentFields = ['contentType', 'parentId', 'slug', 'source', 'title'] as const

export type DocumentWorkspaceMutationResult = {
  documents: LiteWikiDocument[]
  pathChanges: Map<string, string>
  userComponents: LiteWikiUserComponentEntity[]
}

export type DocumentDropTarget = { targetId: string; position: 'before' | 'after' | 'inside' }

export function getDocumentInsertionIndex(
  siblings: readonly Pick<LiteWikiDocument, 'id'>[],
  drop?: DocumentDropTarget
) {
  if (!drop || drop.position === 'inside') return siblings.length
  const index = siblings.findIndex(({ id }) => id === drop.targetId)
  return index < 0 ? siblings.length : index + (drop.position === 'after' ? 1 : 0)
}

export function insertDocumentInOrder(
  documents: LiteWikiDocument[],
  document: LiteWikiDocument,
  drop?: DocumentDropTarget
): LiteWikiDocument[] {
  const siblings = documents.filter((entry) => entry.parentId === document.parentId)
  return insertAtSiblingIndex(documents, document, siblings, getDocumentInsertionIndex(siblings, drop))
}

export function moveDocumentInWorkspace({
  documents,
  sourceId,
  drop,
  updatedAt,
  userComponents
}: {
  documents: LiteWikiDocument[]
  sourceId: string
  drop: DocumentDropTarget
  updatedAt: string
  userComponents: LiteWikiUserComponentEntity[]
}): DocumentWorkspaceMutationResult | null {
  const source = documents.find(({ id }) => id === sourceId)
  const target = documents.find(({ id }) => id === drop.targetId)
  if (!source || !target || source === target) return null

  const parentId = drop.position === 'inside' ? target.id : target.parentId
  if (parentId !== null && (parentId === sourceId || getDocumentDescendantIds(documents, sourceId).has(parentId))) {
    throw createWikiDomainError('Cannot move a document into its own subtree.', 'documentMoveCycle')
  }

  const siblings = documents.filter((entry) => entry.parentId === parentId)
  const oldIndex = siblings.indexOf(source)
  if (oldIndex !== -1) siblings.splice(oldIndex, 1)
  if (siblings.some(({ slug }) => slug === source.slug)) {
    throw createWikiDomainError('A document with this path exists under the destination.', 'documentMoveConflict', {
      title: source.title
    })
  }

  const index = getDocumentInsertionIndex(siblings, drop)
  if (index === oldIndex) return null

  const nextDocuments = insertAtSiblingIndex(
    documents.filter((entry) => entry !== source),
    updateEntity(source, { parentId }),
    siblings,
    index
  )
  return commitDocumentWorkspaceMutation({ nextDocuments, previousDocuments: documents, userComponents, updatedAt })
}

function insertAtSiblingIndex(
  documents: LiteWikiDocument[],
  document: LiteWikiDocument,
  siblings: LiteWikiDocument[],
  index: number
): LiteWikiDocument[] {
  const next = siblings[index]
  const previous = siblings[index - 1]
  const position = next ? documents.indexOf(next) : previous ? documents.indexOf(previous) + 1 : documents.length
  return documents.toSpliced(position, 0, document)
}

export function commitDocumentWorkspaceMutation(options: {
  nextDocuments: LiteWikiDocument[]
  previousDocuments: LiteWikiDocument[]
  updatedAt: string
  userComponents: LiteWikiUserComponentEntity[]
}): DocumentWorkspaceMutationResult {
  const canonicalPathById = buildDocumentCanonicalPathMap(options.nextDocuments)
  const previousById = new Map(options.previousDocuments.map((document) => [document.id, document]))
  const documents = updateEntities(options.nextDocuments, (document) => {
    const canonicalPath = canonicalPathById.get(document.id) as string
    const previousDocument = previousById.get(document.id)
    const entityChanged =
      !previousDocument ||
      previousDocument.canonicalPath !== canonicalPath ||
      documentContentFields.some((field) => previousDocument[field] !== document[field])

    return updateEntity(document, {
      canonicalPath,
      updatedAt: entityChanged ? options.updatedAt : document.updatedAt
    })
  })
  const pathChanges = new Map<string, string>()

  for (const previousDocument of options.previousDocuments) {
    const nextDocument = documents.find((document) => document.id === previousDocument.id)
    if (nextDocument && nextDocument.canonicalPath !== previousDocument.canonicalPath) {
      pathChanges.set(previousDocument.canonicalPath, nextDocument.canonicalPath)
    }
  }

  const rewrittenWorkspace = renameDocumentReferencesInWorkspace({
    documents,
    previousDocuments: options.previousDocuments,
    updatedAt: options.updatedAt,
    userComponents: options.userComponents
  })

  return {
    documents: rewrittenWorkspace.documents,
    pathChanges,
    userComponents: rewrittenWorkspace.userComponents
  }
}

export function deleteDocumentFromWorkspace(documents: LiteWikiDocument[], documentId: string): LiteWikiDocument[] {
  const targetDocument = documents.find((document) => document.id === documentId)
  if (!targetDocument) {
    throw new Error(`Document to delete not found: ${documentId}`)
  }

  const descendantIds = getDocumentDescendantIds(documents, documentId)
  if (descendantIds.size > 0) {
    throw createWikiDomainError(
      `Cannot delete document "${targetDocument.title}": resolve its child documents first.`,
      'documentHasChildren',
      { title: targetDocument.title }
    )
  }

  return documents.filter((document) => document.id !== documentId)
}
