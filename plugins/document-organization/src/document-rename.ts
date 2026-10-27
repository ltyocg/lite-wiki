import type { LiteWikiUserComponentEntity } from '@lite-wiki/wiki-domain/types.ts'
import type { OrganizedDocument } from './document-model.ts'

export function renameDocumentReferencesInWorkspace(options: {
  documents: OrganizedDocument[]
  previousDocuments: OrganizedDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  updatedAt: string
}): {
  documents: OrganizedDocument[]
  userComponents: LiteWikiUserComponentEntity[]
} {
  const nextPathById = new Map(options.documents.map((document) => [document.id, document.canonicalPath] as const))
  const changedPaths = new Map<string, string>()

  for (const previousDocument of options.previousDocuments) {
    const nextPath = nextPathById.get(previousDocument.id)
    if (nextPath && nextPath !== previousDocument.canonicalPath) {
      changedPaths.set(previousDocument.canonicalPath, nextPath)
    }
  }

  if (changedPaths.size === 0) {
    return {
      documents: options.documents,
      userComponents: options.userComponents,
    }
  }

  return {
    documents: options.documents.map((document) => {
      const source = rewriteDocumentReferences(document.source, changedPaths)
      return source === document.source ? document : { ...document, source, updatedAt: options.updatedAt }
    }),
    userComponents: options.userComponents.map((component) => {
      const source = rewriteDocumentReferences(component.source, changedPaths)
      const previewSource = rewriteDocumentReferences(component.previewSource, changedPaths)
      return source === component.source && previewSource === component.previewSource
        ? component
        : { ...component, previewSource, source, updatedAt: options.updatedAt }
    }),
  }
}

function rewriteDocumentReferences(source: string, changedPaths: ReadonlyMap<string, string>): string {
  let rewrittenSource = source
  const replacements = [...changedPaths.entries()].toSorted(([left], [right]) => right.length - left.length)
  for (const [previousPath, nextPath] of replacements) {
    const escapedPath = previousPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}_$.-])${escapedPath}(?=$|\\s|#|[<>()[\\]{}])`, 'gu')
    rewrittenSource = rewrittenSource.replace(pattern, nextPath)
  }
  return rewrittenSource
}
