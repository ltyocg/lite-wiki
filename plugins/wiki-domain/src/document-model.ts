import { createDocumentPath, createDocumentSlug } from './document-paths.ts'
import type { LiteWikiDocument } from './local-store.ts'

export type DocumentPathNode = {
  id: string
  parentId: string | null
  slug: string
}

export function normalizeOrder(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

export function compareDocumentOrder(left: LiteWikiDocument, right: LiteWikiDocument, locale?: string): number {
  return (
    (left.order ?? Number.MAX_SAFE_INTEGER) - (right.order ?? Number.MAX_SAFE_INTEGER) ||
    left.canonicalPath.localeCompare(right.canonicalPath, locale) ||
    left.id.localeCompare(right.id)
  )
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
      throw new Error(`Document ${id} references a missing parentId.`)
    }

    visiting.add(id)
    const slug = createDocumentSlug(document.slug)
    const parentPath = document.parentId ? resolvePath(document.parentId) : null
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
  const descendantIds = new Set<string>()
  const pendingIds = [documentId]

  while (pendingIds.length > 0) {
    const parentId = pendingIds.pop() as string
    for (const document of documents) {
      if (document.parentId !== parentId || descendantIds.has(document.id)) continue
      descendantIds.add(document.id)
      pendingIds.push(document.id)
    }
  }

  return descendantIds
}
