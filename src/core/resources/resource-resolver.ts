import {
  createComponentResourceUri,
  createDocumentResourceUri,
  createStyleResourceUri,
  createVariableResourceUri,
  createVendorResourceUri,
  parseResourceUri,
  type ResourceAddress,
  type ResourceKind
} from './resource-address.ts'

export type ResourceDocumentNode = {
  parent: string | null
  path: string
}

export type ResourceComponentNode = {
  path: string
}

export type ResourceStyleNode = {
  path: string
}

export type ResourceCatalog = {
  components: readonly ResourceComponentNode[]
  documents: readonly ResourceDocumentNode[]
  styles: readonly ResourceStyleNode[]
}

export type ResourceResolveContext = {
  currentComponentPath?: string
}

export type ResolvedResource = {
  address: ResourceAddress
  entityPath: string | null
}

export function resolveResourceReference(
  reference: string,
  catalog: ResourceCatalog,
  context?: ResourceResolveContext,
): ResolvedResource | null {
  const canonicalReference = resolveCanonicalReference(reference, context)
  const address = canonicalReference ? parseResourceUri(canonicalReference) : null
  if (!address) return null

  if (address.kind === 'document') {
    return resolveDocumentResource(address.path, catalog.documents, address)
  }

  if (address.kind === 'component') {
    const entity = catalog.components.find((component) => normalizeStoredPath(component.path) === address.path)
    return entity ? { address, entityPath: entity.path } : { address, entityPath: null }
  }

  if (address.kind === 'style') {
    const entity = catalog.styles.find((style) => normalizeStoredPath(style.path) === address.path)
    return entity ? { address, entityPath: entity.path } : { address, entityPath: null }
  }

  return { address, entityPath: null }
}

export function createResourceReference(kind: ResourceKind, path: string): string {
  if (kind === 'document') return createDocumentResourceUri(path)
  if (kind === 'component') return createComponentResourceUri(path)
  if (kind === 'style') return createStyleResourceUri(path)
  if (kind === 'variable') return createVariableResourceUri(path)
  if (kind === 'vendor') return createVendorResourceUri(path)
  return `lw://system/${path}`
}

function resolveCanonicalReference(reference: string, context?: ResourceResolveContext): string | null {
  if (reference.startsWith('lw://')) return reference
  if (!context?.currentComponentPath || !isRelativeSpecifier(reference)) return null

  const componentPath = normalizeStoredPath(context.currentComponentPath)
  const relativePath = resolveRelativePath(componentPath, reference)
  if (!relativePath) return null

  return relativePath.endsWith('.module.css')
    ? createStyleResourceUri(relativePath)
    : createComponentResourceUri(relativePath)
}

function resolveDocumentResource(
  absolutePath: string,
  documents: readonly ResourceDocumentNode[],
  address: ResourceAddress,
): ResolvedResource | null {
  const documentsByPath = new Map(documents.map((document) => [document.path, document] as const))
  const directMatch = documentsByPath.get(absolutePath)
  if (directMatch) return { address, entityPath: directMatch.path }

  for (const document of documents) {
    if (buildAbsoluteDocumentPath(document.path, documentsByPath) === absolutePath) {
      return { address, entityPath: document.path }
    }
  }

  return { address, entityPath: null }
}

function buildAbsoluteDocumentPath(
  path: string,
  documentsByPath: Map<string, ResourceDocumentNode>,
  visiting = new Set<string>(),
): string {
  const document = documentsByPath.get(path)
  if (!document || !document.parent || document.parent === path || visiting.has(path)) return path

  visiting.add(path)
  const parentPath = buildAbsoluteDocumentPath(document.parent, documentsByPath, visiting)
  visiting.delete(path)
  return `${parentPath}/${path}`
}

function normalizeStoredPath(path: string): string {
  if (path.startsWith('lw://component/')) return path.slice('lw://component/'.length)
  if (path.startsWith('lw://style/')) return path.slice('lw://style/'.length)
  return path
}

function isRelativeSpecifier(value: string): boolean {
  return value.startsWith('./') || value.startsWith('../')
}

function resolveRelativePath(fromFilePath: string, specifier: string): string | null {
  const segments = fromFilePath.split('/')
  segments.pop()

  for (const segment of specifier.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0) return null
      segments.pop()
      continue
    }
    segments.push(segment)
  }

  return segments.join('/')
}
