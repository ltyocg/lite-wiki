import { updateEntities, updateEntity } from './entity-updates.ts'
import type { LiteWikiDocument, LiteWikiUserComponentEntity } from './local-store.ts'

export function renameDocumentReferencesInWorkspace(options: {
  documents: LiteWikiDocument[]
  previousDocuments: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  updatedAt: string
}): {
  documents: LiteWikiDocument[]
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
      userComponents: options.userComponents
    }
  }

  return {
    documents: updateEntities(options.documents, (document) => {
      const source = rewriteDocumentReferences(document.source, changedPaths)
      return updateEntity(document, {
        source,
        updatedAt: source === document.source ? document.updatedAt : options.updatedAt
      })
    }),
    userComponents: updateEntities(options.userComponents, (component) => {
      const source = rewriteDocumentReferences(component.source, changedPaths)
      const previewSource = rewriteDocumentReferences(component.previewSource, changedPaths)
      return updateEntity(component, {
        previewSource,
        source,
        updatedAt:
          source === component.source && previewSource === component.previewSource
            ? component.updatedAt
            : options.updatedAt
      })
    })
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
