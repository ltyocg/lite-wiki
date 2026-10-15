import { resolveResourceReference } from '@lite-wiki/core'
import type { LiteWikiDocumentPath } from '@lite-wiki/wiki-domain/wiki-paths.ts'
import { createDocumentPath } from './document-paths.ts'
import type { OrganizedDocument } from './types.ts'

type DocumentPathNode = Pick<OrganizedDocument, 'canonicalPath' | 'id' | 'parentId' | 'slug'>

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
  if (referenceTarget.startsWith('lw://home/')) {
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
