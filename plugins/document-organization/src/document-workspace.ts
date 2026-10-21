import type { LiteWikiUserComponentEntity } from '@lite-wiki/wiki-domain/types.ts'
import type { OrganizedDocument } from './document-model.ts'
import { buildDocumentCanonicalPathMap, getDocumentDescendantIds } from './document-model.ts'
import { renameDocumentReferencesInWorkspace } from './document-rename.ts'

export type DocumentWorkspaceMutationResult = {
  documents: OrganizedDocument[]
  pathChanges: Map<string, string>
  userComponents: LiteWikiUserComponentEntity[]
}

export function commitDocumentWorkspaceMutation(options: {
  nextDocuments: OrganizedDocument[]
  previousDocuments: OrganizedDocument[]
  updatedAt: string
  userComponents: LiteWikiUserComponentEntity[]
}): DocumentWorkspaceMutationResult {
  const canonicalPathById = buildDocumentCanonicalPathMap(options.nextDocuments)
  const documents = options.nextDocuments.map((document) => {
    const canonicalPath = canonicalPathById.get(document.id) as string
    const previousDocument = options.previousDocuments.find((candidate) => candidate.id === document.id)
    const entityChanged =
      !previousDocument ||
      previousDocument.canonicalPath !== canonicalPath ||
      previousDocument.contentType !== document.contentType ||
      previousDocument.parentId !== document.parentId ||
      previousDocument.slug !== document.slug ||
      previousDocument.source !== document.source ||
      previousDocument.system !== document.system ||
      previousDocument.title !== document.title

    return {
      ...document,
      canonicalPath,
      ...(entityChanged ? { updatedAt: options.updatedAt } : {}),
    }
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
    userComponents: options.userComponents,
  })

  return {
    documents: rewrittenWorkspace.documents,
    pathChanges,
    userComponents: rewrittenWorkspace.userComponents,
  }
}

export function deleteDocumentFromWorkspace(documents: OrganizedDocument[], documentId: string): OrganizedDocument[] {
  const targetDocument = documents.find((document) => document.id === documentId)
  if (!targetDocument) {
    throw new Error(`未找到要删除的文档：${documentId}`)
  }

  const descendantIds = getDocumentDescendantIds(documents, documentId)
  if (descendantIds.size > 0) {
    throw new Error(`无法删除文档“${targetDocument.title}”：请先处理它的子文档。`)
  }

  return documents.filter((document) => document.id !== documentId)
}
