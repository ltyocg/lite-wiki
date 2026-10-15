import { assertPluginId } from '../plugin-types.ts'

export const resourceUriPrefix = 'lw://'

export type ResourceHost = 'home' | 'system' | 'vendor' | 'state' | 'temp'

export type ResourceAddress = {
  canonicalUri: string
  host: ResourceHost
  path: string
}

const reservedResourceHosts = new Set<ResourceHost>(['home', 'system', 'vendor', 'state', 'temp'])
export function createHomeResourceUri(path: string): string {
  return createHostedResourceUri('home', path)
}

export function createSystemResourceUri(path: string): string {
  return createHostedResourceUri('system', path)
}

export function createVendorResourceUri(path: string): string {
  return createHostedResourceUri('vendor', path)
}

export function createStateResourceUri(path: string): string {
  return createHostedResourceUri('state', path)
}

export function createTempResourceUri(path: string): string {
  return createHostedResourceUri('temp', path)
}

export function createPluginResourcePath(pluginId: string, relativePath: string): string {
  assertPluginId(pluginId)
  const normalizedPath = normalizeRelativeResourcePath(relativePath, '插件资源相对路径')
  return createSystemResourceUri(`plugins/${pluginId}/${normalizedPath}`)
}

export function createHostedResourceUri(host: ResourceHost, path: string): string {
  const normalizedPath = normalizeResourcePath(path)
  assertResourcePath(normalizedPath)
  return `${resourceUriPrefix}${host}/${encodeResourcePath(normalizedPath)}`
}

export function parseResourceUri(value: string): ResourceAddress | null {
  if (!value.startsWith(resourceUriPrefix)) return null

  const remainder = value.slice(resourceUriPrefix.length)
  const separatorIndex = remainder.indexOf('/')
  if (separatorIndex <= 0) return null

  const host = remainder.slice(0, separatorIndex)
  if (!reservedResourceHosts.has(host as ResourceHost)) return null

  let path: string
  try {
    path = normalizeResourcePath(decodeResourcePath(remainder.slice(separatorIndex + 1)))
    assertResourcePath(path)
  } catch {
    return null
  }

  return {
    canonicalUri: createHostedResourceUri(host as ResourceHost, path),
    host: host as ResourceHost,
    path,
  }
}

export function getResourcePath(value: string, expectedHost?: ResourceHost): string | null {
  const address = parseResourceUri(value)
  if (!address || (expectedHost && address.host !== expectedHost)) return null
  return address.path
}

export function isResourceUri(value: string, expectedHost?: ResourceHost): boolean {
  const address = parseResourceUri(value)
  return address !== null && (expectedHost === undefined || address.host === expectedHost)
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
    .map((segment) => encodeURIComponent(segment).replace(/%40/gi, '@'))
    .join('/')
}

function decodeResourcePath(path: string): string {
  return path
    .split('/')
    .map((segment) => decodeURIComponent(segment))
    .join('/')
}
