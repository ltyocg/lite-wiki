import { resolveResourceReference } from '../../kernel/resources/resource-resolver.ts'
import type { LiteWikiDocument } from './types.ts'
import { createDocumentPath, type LiteWikiDocumentPath } from './wiki-paths.ts'

type DocumentPathNode = Pick<LiteWikiDocument, 'canonicalPath' | 'id' | 'parentId' | 'slug'>

export function createAbsoluteDocumentReferencePath(
  path: LiteWikiDocumentPath,
  documents: DocumentPathNode[],
): LiteWikiDocumentPath {
  return documents.find((document) => document.canonicalPath === path)?.canonicalPath ?? path
}

export function resolveDocumentReferencePath(
  referencePath: string,
  documents: DocumentPathNode[],
): LiteWikiDocumentPath | null {
  const [referenceTarget] = referencePath.split('#', 2)
  if (referenceTarget.startsWith('lw://resource/')) {
    return resolveResourceReference(referenceTarget, {
      resources: documents.map((document) => ({ path: document.canonicalPath })),
    })?.entityPath as LiteWikiDocumentPath | null
  }

  let normalizedReferencePath: LiteWikiDocumentPath
  try {
    normalizedReferencePath = createDocumentPath(referencePath)
  } catch {
    return null
  }

  const directMatch = documents.find((document) => document.canonicalPath === normalizedReferencePath)
  if (directMatch) {
    return normalizedReferencePath
  }

  return null
}
