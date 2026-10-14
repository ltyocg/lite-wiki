export const resourceUriPrefix = 'lw://'

export type ResourceNamespace = 'resource' | 'system' | 'vendor'

export type ResourceAddress = {
  canonicalUri: string
  namespace: ResourceNamespace
  path: string
}

const resourceNamespaces = new Set<ResourceNamespace>(['resource', 'system', 'vendor'])
const pluginResourceNamespacePattern = /^[a-z][a-z0-9-]*$/

export function createResourceUri(path: string): string {
  return createNamespacedResourceUri('resource', path)
}

export function createSystemResourceUri(path: string): string {
  return createNamespacedResourceUri('system', path)
}

export function createVendorResourceUri(path: string): string {
  return createNamespacedResourceUri('vendor', path)
}

export function createPluginResourcePath(resourceNamespace: string, relativePath: string): string {
  if (!pluginResourceNamespacePattern.test(resourceNamespace)) {
    throw new Error(`插件资源命名空间格式非法：${resourceNamespace}`)
  }
  const normalizedPath = normalizeRelativeResourcePath(relativePath, '插件资源相对路径')
  return createSystemResourceUri(`plugins/${resourceNamespace}/${normalizedPath}`)
}

export function createNamespacedResourceUri(namespace: ResourceNamespace, path: string): string {
  const normalizedPath = normalizeResourcePath(path)
  assertResourcePath(normalizedPath)
  return `${resourceUriPrefix}${namespace}/${encodeResourcePath(normalizedPath)}`
}

export function parseResourceUri(value: string): ResourceAddress | null {
  if (!value.startsWith(resourceUriPrefix)) return null

  const remainder = value.slice(resourceUriPrefix.length)
  const separatorIndex = remainder.indexOf('/')
  if (separatorIndex <= 0) return null

  const namespace = remainder.slice(0, separatorIndex)
  if (!resourceNamespaces.has(namespace as ResourceNamespace)) return null

  let path: string
  try {
    path = normalizeResourcePath(decodeResourcePath(remainder.slice(separatorIndex + 1)))
    assertResourcePath(path)
  } catch {
    return null
  }

  return {
    canonicalUri: createNamespacedResourceUri(namespace as ResourceNamespace, path),
    namespace: namespace as ResourceNamespace,
    path,
  }
}

export function getResourcePath(value: string, expectedNamespace?: ResourceNamespace): string | null {
  const address = parseResourceUri(value)
  if (!address || (expectedNamespace && address.namespace !== expectedNamespace)) return null
  return address.path
}

export function isResourceUri(value: string, expectedNamespace?: ResourceNamespace): boolean {
  const address = parseResourceUri(value)
  return address !== null && (expectedNamespace === undefined || address.namespace === expectedNamespace)
}

export function normalizeResourcePath(value: string): string {
  return value.trim().replace(/\\/g, '/')
}

function normalizeRelativeResourcePath(value: string, label: string): string {
  const normalizedPath = value.replace(/^\/+/, '')
  const pathSegments = normalizedPath.split('/')
  if (
    normalizedPath === '' ||
    normalizedPath.includes('?') ||
    normalizedPath.includes('#') ||
    normalizedPath.includes('\\') ||
    pathSegments.some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw new Error(`${label}格式非法：${value}`)
  }
  return normalizedPath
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
