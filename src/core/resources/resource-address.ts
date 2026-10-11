export const resourceUriPrefix = 'lw://'

export type ResourceKind = 'document' | 'component' | 'style' | 'system' | 'variable' | 'vendor'

export type ResourceAddress = {
  canonicalUri: string
  kind: ResourceKind
  path: string
}

const resourceKinds = new Set<ResourceKind>(['document', 'component', 'style', 'system', 'variable', 'vendor'])

export function createResourceUri(kind: ResourceKind, path: string): string {
  const normalizedPath = normalizeResourcePath(path)
  assertResourcePath(normalizedPath)
  return `${resourceUriPrefix}${kind}/${encodeResourcePath(normalizedPath)}`
}

export function createDocumentResourceUri(path: string): string {
  return createResourceUri('document', path)
}

export function createComponentResourceUri(path: string): string {
  return createResourceUri('component', path)
}

export function createStyleResourceUri(path: string): string {
  return createResourceUri('style', path)
}

export function createSystemResourceUri(path: string): string {
  return createResourceUri('system', path)
}

export function createVariableResourceUri(path: string): string {
  return createResourceUri('variable', path)
}

export function createVendorResourceUri(path: string): string {
  return createResourceUri('vendor', path)
}

export function parseResourceUri(value: string): ResourceAddress | null {
  if (!value.startsWith(resourceUriPrefix)) return null

  const remainder = value.slice(resourceUriPrefix.length)
  const separatorIndex = remainder.indexOf('/')
  if (separatorIndex <= 0) return null

  const kind = remainder.slice(0, separatorIndex)
  if (!resourceKinds.has(kind as ResourceKind)) return null

  let path: string
  try {
    path = normalizeResourcePath(decodeResourcePath(remainder.slice(separatorIndex + 1)))
  } catch {
    return null
  }
  try {
    assertResourcePath(path)
  } catch {
    return null
  }

  return {
    canonicalUri: createResourceUri(kind as ResourceKind, path),
    kind: kind as ResourceKind,
    path,
  }
}

export function getResourcePath(value: string, expectedKind?: ResourceKind): string | null {
  const address = parseResourceUri(value)
  if (!address || (expectedKind && address.kind !== expectedKind)) return null
  return address.path
}

export function isResourceUri(value: string, expectedKind?: ResourceKind): boolean {
  const address = parseResourceUri(value)
  return address !== null && (expectedKind === undefined || address.kind === expectedKind)
}

export function normalizeResourcePath(value: string): string {
  return value.trim().replace(/\\/g, '/')
}

function assertResourcePath(value: string): void {
  if (value === '') throw new Error('资源路径不能为空。')
  if (value.startsWith('/') || value.endsWith('/')) throw new Error(`资源路径不能以斜杠开头或结尾：${value}`)
  if (value.includes('#') || value.includes('?') || /[\r\n]/.test(value)) {
    throw new Error(`资源路径不能包含片段、查询参数或换行：${value}`)
  }

  const segments = value.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new Error(`资源路径不能包含空路径段或 . / ..：${value}`)
  }
}

function encodeResourcePath(path: string): string {
  return path
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

function decodeResourcePath(path: string): string {
  return path
    .split('/')
    .map((segment) => decodeURIComponent(segment))
    .join('/')
}
