import { buildDocumentCanonicalPathMap, getDocumentDescendantIds } from './document-model.ts'
import { renameDocumentReferencesInWorkspace } from './document-rename.ts'
import { createWikiDomainError } from './domain-errors.ts'
import { updateEntities, updateEntity } from './entity-updates.ts'
import type { LiteWikiDocument, LiteWikiUserComponentEntity } from './local-store.ts'

const documentContentFields = ['contentType', 'parentId', 'slug', 'source', 'system', 'title'] as const

export type DocumentWorkspaceMutationResult = {
  documents: LiteWikiDocument[]
  pathChanges: Map<string, string>
  userComponents: LiteWikiUserComponentEntity[]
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
