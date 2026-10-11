import {resolveResourceReference} from '../../../core/resources/resource-resolver.ts'
import type {LiteWikiDocument} from '../types.ts'
import {createDocumentPath, type LiteWikiDocumentPath} from './wiki-paths.ts'

type DocumentPathNode = Pick<LiteWikiDocument, 'parent' | 'path'>

export function createAbsoluteDocumentReferencePath(
  path: LiteWikiDocumentPath,
  documents: DocumentPathNode[],
): LiteWikiDocumentPath {
  const documentsByPath = new Map(documents.map((document) => [document.path, document] as const))
  return buildAbsoluteDocumentReferencePath(path, documentsByPath, new Map())
}

export function resolveDocumentReferencePath(
  referencePath: string,
  documents: DocumentPathNode[],
): LiteWikiDocumentPath | null {
  const [referenceTarget] = referencePath.split('#', 2)
  if (referenceTarget.startsWith('lw://document/')) {
    return resolveResourceReference(referenceTarget, {
      components: [],
      documents,
      styles: [],
    })?.entityPath as LiteWikiDocumentPath | null
  }

  let normalizedReferencePath: LiteWikiDocumentPath
  try {
    normalizedReferencePath = createDocumentPath(referencePath)
  } catch {
    return null
  }

  const documentsByPath = new Map(documents.map((document) => [document.path, document] as const))
  if (documentsByPath.has(normalizedReferencePath)) {
    return normalizedReferencePath
  }

  const cache = new Map<LiteWikiDocumentPath, LiteWikiDocumentPath>()
  for (const document of documents) {
    if (buildAbsoluteDocumentReferencePath(document.path, documentsByPath, cache) === normalizedReferencePath) {
      return document.path
    }
  }

  return null
}

function buildAbsoluteDocumentReferencePath(
  path: LiteWikiDocumentPath,
  documentsByPath: Map<LiteWikiDocumentPath, DocumentPathNode>,
  cache: Map<LiteWikiDocumentPath, LiteWikiDocumentPath>,
  visiting = new Set<LiteWikiDocumentPath>(),
): LiteWikiDocumentPath {
  const cachedPath = cache.get(path)
  if (cachedPath) {
    return cachedPath
  }

  const document = documentsByPath.get(path)
  if (!document) {
    cache.set(path, path)
    return path
  }

  if (!document.parent || document.parent === document.path || visiting.has(path)) {
    cache.set(path, document.path)
    return document.path
  }

  visiting.add(path)
  const parentAbsolutePath = buildAbsoluteDocumentReferencePath(document.parent, documentsByPath, cache, visiting)
  visiting.delete(path)

  const absolutePath = createDocumentPath(`${parentAbsolutePath}/${document.path}`)
  cache.set(path, absolutePath)
  return absolutePath
}
