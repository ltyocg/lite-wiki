import { createHomeResourceUri, parseResourceUri, type ResourceAddress } from './resource-address.ts'

export type ResourceNode = {
  path: string
}

export type ResourceCatalog = {
  resources: readonly ResourceNode[]
}

export type ResourceResolveContext = {
  currentResourcePath?: string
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

  const entity = catalog.resources.find((resource) => normalizeStoredPath(resource.path) === address.path)
  return { address, entityPath: entity?.path ?? null }
}

export function createResourceReference(path: string): string {
  return createHomeResourceUri(path)
}

function resolveCanonicalReference(reference: string, context?: ResourceResolveContext): string | null {
  if (reference.startsWith('lw://')) return reference
  if (!context?.currentResourcePath || !isRelativeSpecifier(reference)) return null

  const resourcePath = normalizeStoredPath(context.currentResourcePath)
  const relativePath = resolveRelativePath(resourcePath, reference)
  return relativePath ? createHomeResourceUri(relativePath) : null
}

function normalizeStoredPath(path: string): string {
  const address = parseResourceUri(path)
  return address?.host === 'home' ? address.path : path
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
