import { assertDocumentId } from '@lite-wiki/wiki-domain/document-id.ts'
import type {
  LiteWikiDocument as WikiContentDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '@lite-wiki/wiki-domain/types.ts'
import { createDocumentPath, createDocumentSlug } from './document-paths.ts'

export type OrganizedDocument = WikiContentDocument & {
  canonicalPath: string
  parentId: string | null
  slug: string
}

export type OrganizedEntity = OrganizedDocument | LiteWikiUserComponentEntity | LiteWikiUserStyleEntity

export type LiteWikiDocument = OrganizedDocument
export type LiteWikiEntity = OrganizedEntity

export type DocumentPathNode = {
  id: string
  parentId: string | null
  slug: string
}

export function buildDocumentCanonicalPathMap(documents: readonly DocumentPathNode[]): Map<string, string> {
  const documentById = new Map<string, DocumentPathNode>()
  for (const document of documents) {
    assertDocumentId(document.id)
    if (documentById.has(document.id)) {
      throw new Error(`发现重复的文档 id：${document.id}`)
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
      throw new Error(`文档父级关系存在循环：${id}`)
    }

    const document = documentById.get(id)
    if (!document) {
      throw new Error(`文档 ${id} 的 parentId 不存在。`)
    }

    visiting.add(id)
    const slug = createDocumentSlug(document.slug)
    const parentPath = document.parentId ? resolvePath(document.parentId) : null
    const canonicalPath = createDocumentPath(parentPath ? `${parentPath}/${slug}` : slug)
    visiting.delete(id)

    const existingId = idsByPath.get(canonicalPath)
    if (existingId && existingId !== id) {
      throw new Error(`发现重复的文档路径：${canonicalPath}`)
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
