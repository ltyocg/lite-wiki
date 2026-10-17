export type LiteWikiComponentPath = string & { readonly __liteWikiComponentPath: unique symbol }
export type LiteWikiLocalStylePath = string & { readonly __liteWikiLocalStylePath: unique symbol }

const localStyleSuffix = '.module.css'
const invalidComponentSegmentPattern = /(^\/|\/$|\/\/|(?:^|\/)\.\.?(?:\/|$))/
const invalidFileCharacterPattern = /[\\:*?"<>|]/

export function createComponentPath(resourceId: string): LiteWikiComponentPath {
  const normalizedPath = normalizeComponentRelativePath(resourceId)
  assertValidComponentRelativePath(normalizedPath)
  return normalizedPath as LiteWikiComponentPath
}

export function createLocalComponentFilePath(path: LiteWikiComponentPath): string {
  return getComponentRelativePath(path)
}

export function createLocalStylePath(resourceId: string): LiteWikiLocalStylePath {
  const normalizedPath = normalizeComponentRelativePath(resourceId)
  assertValidLocalStyleRelativePath(normalizedPath)
  return normalizedPath as LiteWikiLocalStylePath
}

export function parseLocalComponentFilePath(value: string): {
  path: LiteWikiComponentPath
  relativePath: string
} | null {
  return parseComponentReference(value)
}

export function parseLocalStyleFilePath(value: string): {
  path: LiteWikiLocalStylePath
  relativePath: string
} | null {
  return parseStyleReference(value)
}

export function parseComponentReference(value: string): {
  path: LiteWikiComponentPath
  relativePath: string
} | null {
  try {
    const path = createComponentPath(value)
    return { path, relativePath: path }
  } catch {
    return null
  }
}

export function parseStyleReference(value: string): {
  path: LiteWikiLocalStylePath
  relativePath: string
} | null {
  try {
    const path = createLocalStylePath(value)
    return { path, relativePath: path }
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
  assertValidComponentRelativePath(path)
  return path
}

function normalizeComponentRelativePath(value: string): string {
  return value.trim().replace(/^\/+/, '').replace(/\\/g, '/')
}

function assertValidComponentRelativePath(value: string) {
  if (value === '') throw new Error('组件资源名称不能为空。')
  if (invalidComponentSegmentPattern.test(value)) throw new Error(`无效的组件资源名称：${value}`)
  if (!/\.(jsx|tsx)$/.test(value)) throw new Error(`组件资源名称必须以 .jsx 或 .tsx 结尾：${value}`)
  if (value.split('/').some((segment) => segment === '' || invalidFileCharacterPattern.test(segment)))
    throw new Error(`无效的组件资源名称片段：${value}`)
}

function assertValidLocalStyleRelativePath(value: string) {
  if (value === '') throw new Error('样式资源名称不能为空。')
  if (invalidComponentSegmentPattern.test(value)) throw new Error(`无效的样式资源名称：${value}`)
  if (!value.endsWith(localStyleSuffix)) throw new Error(`样式资源名称必须以 ${localStyleSuffix} 结尾：${value}`)
  if (value.split('/').some((segment) => segment === '' || invalidFileCharacterPattern.test(segment)))
    throw new Error(`无效的样式资源名称片段：${value}`)
}

function sanitizeComponentFileStem(value: string): string {
  const compactValue = value.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  if (compactValue === '') return ''
  const words = compactValue.split(/\s+/)
  const asciiWords = words.map((word) => word.replace(/[^A-Za-z0-9]/g, '')).filter((word) => word !== '')
  if (asciiWords.length === 0) return ''
  return asciiWords.map((word) => word.slice(0, 1).toUpperCase() + word.slice(1)).join('')
}
