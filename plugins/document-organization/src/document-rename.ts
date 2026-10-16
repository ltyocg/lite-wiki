import { createHostedResourceUri, parseResourceUri } from '@lite-wiki/core'
import type { LiteWikiUserComponentEntity } from '@lite-wiki/wiki-domain/types.ts'
import type { OrganizedDocument } from './types.ts'

const documentResourcePrefix = 'lw://home/'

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
  const rewriteReference = (reference: string, isAngleReference: boolean): string => {
    const hashIndex = reference.indexOf('#')
    const target = hashIndex === -1 ? reference : reference.slice(0, hashIndex)
    const fragment = hashIndex === -1 ? '' : reference.slice(hashIndex)
    const address = parseResourceUri(target)
    if (!address || address.host !== 'home') return reference

    const nextPath = changedPaths.get(address.path)
    if (!nextPath) return reference

    const rawPath = target.slice(documentResourcePrefix.length)
    const isEncodedReference = rawPath !== address.path
    const shouldEncodePath =
      isEncodedReference || (isAngleReference ? /[<>]/.test(nextPath) : /[\s"'<>`()\x5B\x5D{}]/.test(nextPath))
    const nextReference = shouldEncodePath
      ? createHostedResourceUri('home', nextPath)
      : `${documentResourcePrefix}${nextPath}`
    return `${nextReference}${fragment}`
  }

  let rewrittenSource = ''
  let cursor = 0

  while (cursor < source.length) {
    const referenceStart = source.indexOf(documentResourcePrefix, cursor)
    if (referenceStart === -1) {
      rewrittenSource += source.slice(cursor)
      break
    }

    if (!hasReferenceBoundary(source, referenceStart)) {
      rewrittenSource += source.slice(cursor, referenceStart + documentResourcePrefix.length)
      cursor = referenceStart + documentResourcePrefix.length
      continue
    }

    let isAngleReference = source[referenceStart - 1] === '<'
    let referenceEnd = isAngleReference
      ? source.indexOf('>', referenceStart + documentResourcePrefix.length)
      : findBareReferenceEnd(source, referenceStart + documentResourcePrefix.length)

    if (referenceEnd === -1) {
      isAngleReference = false
      referenceEnd = findBareReferenceEnd(source, referenceStart + documentResourcePrefix.length)
    }

    const reference = source.slice(referenceStart, referenceEnd)
    rewrittenSource += source.slice(cursor, referenceStart)
    rewrittenSource += rewriteReference(reference, isAngleReference)
    cursor = referenceEnd
  }

  return rewrittenSource
}

function hasReferenceBoundary(source: string, referenceStart: number): boolean {
  const previousCharacter = source[referenceStart - 1]
  return previousCharacter === undefined || !/[\p{L}\p{N}_$.-]/u.test(previousCharacter)
}

function findBareReferenceEnd(source: string, start: number): number {
  let cursor = start
  while (cursor < source.length && !/[\s"'<>`()\x5B\x5D{}]/.test(source[cursor] ?? '')) {
    cursor += 1
  }
  return cursor
}
