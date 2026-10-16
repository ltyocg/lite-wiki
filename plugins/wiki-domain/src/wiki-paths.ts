import { createHostedResourceUri, getResourcePath, parseResourceUri } from '@lite-wiki/core'

export type LiteWikiDocumentPath = string
export type LiteWikiComponentPath = `lw://home/${string}`
export type LiteWikiLocalStylePath = `lw://home/${string}.module.css`

const localComponentPrefix = 'lw://home/'
const localStyleSuffix = '.module.css'
const invalidComponentSegmentPattern = /(^\/|\/$|\/\/|(?:^|\/)\.\.?(?:\/|$))/
const invalidFileCharacterPattern = /[\\:*?"<>|]/

export function createComponentPath(relativePath: string): LiteWikiComponentPath {
  const normalizedPath = normalizeComponentRelativePath(relativePath)
  assertValidComponentRelativePath(normalizedPath)
  return createHostedResourceUri('home', normalizedPath) as LiteWikiComponentPath
}

export function createLocalComponentFilePath(path: LiteWikiComponentPath): string {
  const relativePath = getComponentRelativePath(path)
  return `${localComponentPrefix}${relativePath}`
}

export function createLocalStylePath(relativePath: string): LiteWikiLocalStylePath {
  const normalizedPath = normalizeComponentRelativePath(relativePath)
  assertValidLocalStyleRelativePath(normalizedPath)
  return createHostedResourceUri('home', normalizedPath) as LiteWikiLocalStylePath
}

export function parseLocalComponentFilePath(value: string): {
  path: LiteWikiComponentPath
  relativePath: string
} | null {
  if (!value.startsWith(localComponentPrefix)) return null
  return parseComponentReference(value)
}

export function parseLocalStyleFilePath(value: string): {
  path: LiteWikiLocalStylePath
  relativePath: string
} | null {
  if (!value.startsWith(localComponentPrefix)) return null
  return parseStyleReference(value)
}

export function parseComponentReference(value: string): {
  path: LiteWikiComponentPath
  relativePath: string
} | null {
  const address = parseResourceUri(value)
  if (!address || address.host !== 'home') return null
  const relativePath = address.path
  try {
    return {
      path: address.canonicalUri as LiteWikiComponentPath,
      relativePath: normalizeComponentRelativePath(relativePath),
    }
  } catch {
    return null
  }
}

export function parseStyleReference(value: string): {
  path: LiteWikiLocalStylePath
  relativePath: string
} | null {
  const address = parseResourceUri(value)
  if (!address || address.host !== 'home') return null
  const relativePath = address.path
  try {
    assertValidLocalStyleRelativePath(relativePath)
    return {
      path: address.canonicalUri as LiteWikiLocalStylePath,
      relativePath: normalizeComponentRelativePath(relativePath),
    }
  } catch {
    return null
  }
}

export function getComponentFileName(path: LiteWikiComponentPath): string {
  return getComponentRelativePath(path).split('/').at(-1) ?? 'Component.tsx'
}

export function createUniqueComponentPath(
  knownPaths: Iterable<LiteWikiComponentPath>,
  preferredTitle: string,
  extension: '.jsx' | '.tsx' = '.tsx',
): LiteWikiComponentPath {
  const existingPaths = new Set(knownPaths)
  const baseName = sanitizeComponentFileStem(preferredTitle) || 'Component'
  let candidate = `${baseName}${extension}`
  let index = 2
  while (existingPaths.has(createComponentPath(candidate))) {
    candidate = `${baseName}-${index}${extension}`
    index += 1
  }
  return createComponentPath(candidate)
}

export function getComponentRelativePath(path: LiteWikiComponentPath): string {
  const relativePath = getResourcePath(path, 'home')
  if (!relativePath) throw new Error(`无效的组件资源地址：${path}`)
  return relativePath
}

function normalizeComponentRelativePath(value: string): string {
  return value.trim().replace(/^\/+/, '').replace(/\\/g, '/')
}

function assertValidComponentRelativePath(value: string) {
  if (value === '') throw new Error('组件路径不能为空。')
  if (invalidComponentSegmentPattern.test(value)) throw new Error(`无效的组件路径：${value}`)
  if (!/\.(jsx|tsx)$/.test(value)) throw new Error(`组件路径必须以 .jsx 或 .tsx 结尾：${value}`)
  if (value.split('/').some((segment) => segment === '' || invalidFileCharacterPattern.test(segment)))
    throw new Error(`无效的组件路径片段：${value}`)
}

function assertValidLocalStyleRelativePath(value: string) {
  if (value === '') throw new Error('样式路径不能为空。')
  if (invalidComponentSegmentPattern.test(value)) throw new Error(`无效的样式路径：${value}`)
  if (!value.endsWith(localStyleSuffix)) throw new Error(`样式路径必须以 ${localStyleSuffix} 结尾：${value}`)
  if (value.split('/').some((segment) => segment === '' || invalidFileCharacterPattern.test(segment)))
    throw new Error(`无效的样式路径片段：${value}`)
}

function sanitizeComponentFileStem(value: string): string {
  const compactValue = value.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  if (compactValue === '') return ''
  const words = compactValue.split(/\s+/)
  const asciiWords = words.map((word) => word.replace(/[^A-Za-z0-9]/g, '')).filter((word) => word !== '')
  if (asciiWords.length === 0) return ''
  return asciiWords.map((word) => word.slice(0, 1).toUpperCase() + word.slice(1)).join('')
}
