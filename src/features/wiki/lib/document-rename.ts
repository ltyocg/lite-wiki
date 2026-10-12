import {parseResourceUri} from '../../../core/resources/resource-address.ts'
import type {LiteWikiDocument, LiteWikiUserComponentEntity} from '../types.ts'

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
  const rewriteReference = (reference: string): string => {
    const hashIndex = reference.indexOf('#')
    const target = hashIndex === -1 ? reference : reference.slice(0, hashIndex)
    const fragment = hashIndex === -1 ? '' : reference.slice(hashIndex)
    const address = parseResourceUri(target)
    if (!address || address.kind !== 'document') return reference

    const nextPath = changedPaths.get(address.path)
    return nextPath ? `lw://document/${nextPath}${fragment}` : reference
  }

  return source
    .replace(/<(lw:\/\/document\/[^>]+)>/g, (_match, reference: string) => `<${rewriteReference(reference)}>`)
    .replace(/lw:\/\/document\/[^\s"'<>`()\x5b\x5d{}]+/g, rewriteReference)
}
