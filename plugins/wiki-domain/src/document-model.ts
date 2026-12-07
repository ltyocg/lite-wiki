import { createDocumentPath, createDocumentSlug } from './document-paths.ts'
import { createWikiDomainError } from './domain-errors.ts'

export type DocumentPathNode = {
  id: string
  parentId: string | null
  slug: string
}

export function buildDocumentCanonicalPathMap(documents: readonly DocumentPathNode[]): Map<string, string> {
  const documentById = new Map<string, DocumentPathNode>()
  for (const document of documents) {
    if (documentById.has(document.id)) {
      throw new Error(`Duplicate document id: ${document.id}`)
    }
    documentById.set(document.id, document)
  }

  const pathsById = new Map<string, string>()
  const idsByPath = new Map<string, string>()
  const visiting = new Set<string>()

  const resolvePath = (id: string): string => {
    const cachedPath = pathsById.get(id)
    if (cachedPath) return cachedPath

    if (visiting.has(id)) {
      throw new Error(`Document parent relationship has a cycle: ${id}`)
    }

    const document = documentById.get(id)
    if (!document) {
      throw createWikiDomainError(`Document ${id} references a missing parentId.`, 'documentMissingParent', { id })
    }

    visiting.add(id)
    const slug = createDocumentSlug(document.slug)
    const parentPath = document.parentId === null ? null : resolvePath(document.parentId)
    const canonicalPath = createDocumentPath(parentPath ? `${parentPath}/${slug}` : slug)
    visiting.delete(id)

    const existingId = idsByPath.get(canonicalPath)
    if (existingId && existingId !== id) {
      throw new Error(`Duplicate document path: ${canonicalPath}`)
    }

    idsByPath.set(canonicalPath, id)
    pathsById.set(id, canonicalPath)
    return canonicalPath
  }

  for (const document of documents) {
    resolvePath(document.id)
  }

  return pathsById
}

export function getDocumentDescendantIds(documents: readonly DocumentPathNode[], documentId: string): Set<string> {
  const childrenByParentId = new Map<string, string[]>()
  for (const document of documents) {
    if (document.parentId === null) continue
    let children = childrenByParentId.get(document.parentId)
    if (!children) {
      children = []
      childrenByParentId.set(document.parentId, children)
    }
    children.push(document.id)
  }

  const descendantIds = new Set<string>()
  const pendingIds = [documentId]
  while (pendingIds.length > 0) {
    const parentId = pendingIds.pop() as string
    for (const childId of childrenByParentId.get(parentId) ?? []) {
      if (descendantIds.has(childId)) continue
      descendantIds.add(childId)
      pendingIds.push(childId)
    }
  }

  return descendantIds
}
