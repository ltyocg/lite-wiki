import { resolveResourceReference } from '@lite-wiki/core'
import { createDocumentPath } from './document-paths.ts'
import type { OrganizedDocument } from './types.ts'

type DocumentPathNode = Pick<OrganizedDocument, 'canonicalPath' | 'id' | 'parentId' | 'slug'>

export function createAbsoluteDocumentReferencePath(path: string, documents: DocumentPathNode[]): string {
  return documents.find((document) => document.canonicalPath === path)?.canonicalPath ?? path
}

export function resolveDocumentReferencePath(referencePath: string, documents: DocumentPathNode[]): string | null {
  const [referenceTarget] = referencePath.split('#', 2)
  if (referenceTarget.startsWith('lw://home/')) {
    return resolveResourceReference(
      referenceTarget,
      documents.map((document) => document.canonicalPath),
    )?.entityPath as string | null
  }

  let normalizedReferencePath: string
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
