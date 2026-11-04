import { createDocumentPath } from './document-paths.ts'
import type { LiteWikiDocument } from './local-store.ts'

type DocumentPathNode = Pick<LiteWikiDocument, 'canonicalPath' | 'id' | 'parentId' | 'slug'>

export function createAbsoluteDocumentReferencePath(path: string, documents: DocumentPathNode[]): string {
  return documents.find((document) => document.canonicalPath === path)?.canonicalPath ?? path
}

export function resolveDocumentReferencePath(referencePath: string, documents: DocumentPathNode[]): string | null {
  let normalizedReferencePath: string
  try {
    normalizedReferencePath = createDocumentPath(referencePath.split('#', 2)[0] ?? '')
  } catch {
    return null
  }

  const directMatch = documents.find((document) => document.canonicalPath === normalizedReferencePath)
  if (directMatch) {
    return normalizedReferencePath
  }

  return null
}
