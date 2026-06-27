export type LiteWikiDocumentPath = string
export type LiteWikiComponentPath = `@:/${string}`
export type LiteWikiLocalStylePath = `$:/local/components/${string}.module.css`

const componentPathPrefix = '@:/'
const localComponentPrefix = '$:/local/components/'
const localStyleSuffix = '.module.css'
const invalidDocumentPrefixPattern = /^[$@]/
const invalidDocumentCharacterPattern = /[#\r\n]/
const invalidComponentSegmentPattern = /(^\/|\/$|\/\/|(?:^|\/)\.\.?(?:\/|$))/
const invalidFileCharacterPattern = /[\\:*?"<>|]/

export function createDocumentPath(name: string): LiteWikiDocumentPath {
  const normalizedName = normalizeDocumentName(name)
  assertValidDocumentName(normalizedName)
  return normalizedName
}

export function isDocumentPath(value: string): value is LiteWikiDocumentPath {
  return parseDocumentReference(value) !== null
}

export function createComponentPath(relativePath: string): LiteWikiComponentPath {
  const normalizedPath = normalizeComponentRelativePath(relativePath)
  assertValidComponentRelativePath(normalizedPath)
  return `${componentPathPrefix}${normalizedPath}` as LiteWikiComponentPath
}

export function createLocalComponentFilePath(path: LiteWikiComponentPath): string {
  return `${localComponentPrefix}${path.slice(componentPathPrefix.length)}`
}

export function createLocalStylePath(relativePath: string): LiteWikiLocalStylePath {
  const normalizedPath = normalizeComponentRelativePath(relativePath)
  assertValidLocalStyleRelativePath(normalizedPath)
  return `${localComponentPrefix}${normalizedPath}` as LiteWikiLocalStylePath
}

export function parseLocalComponentFilePath(value: string): {
  path: LiteWikiComponentPath
  relativePath: string
} | null {
  if (!value.startsWith(localComponentPrefix)) return null

  const relativePath = value.slice(localComponentPrefix.length)
  try {
    return {
      path: createComponentPath(relativePath),
      relativePath: normalizeComponentRelativePath(relativePath),
    }
  } catch {
    return null
  }
}

export function parseLocalStyleFilePath(value: string): {
  path: LiteWikiLocalStylePath
  relativePath: string
} | null {
  if (!value.startsWith(localComponentPrefix)) return null

  const relativePath = value.slice(localComponentPrefix.length)
  try {
    return {
      path: createLocalStylePath(relativePath),
      relativePath: normalizeComponentRelativePath(relativePath),
    }
  } catch {
    return null
  }
}

export function parseComponentReference(value: string): {
  path: LiteWikiComponentPath
  relativePath: string
} | null {
  if (!value.startsWith(componentPathPrefix)) return null

  const relativePath = value.slice(componentPathPrefix.length)
  try {
    return {
      path: createComponentPath(relativePath),
      relativePath: normalizeComponentRelativePath(relativePath),
    }
  } catch {
    return null
  }
}

export function parseDocumentReference(value: string): {
  fragment: string | null
  path: LiteWikiDocumentPath
} | null {
  if (!value || value.startsWith(componentPathPrefix) || value.startsWith('$:/')) return null

  const [pathValue, fragment] = value.split('#', 2)
  try {
    return {
      fragment: fragment ? decodeFragment(fragment) : null,
      path: createDocumentPath(pathValue),
    }
  } catch {
    return null
  }
}

export function createUniqueDocumentPath(
  knownPaths: Iterable<LiteWikiDocumentPath>,
  preferredName: string,
): LiteWikiDocumentPath {
  const existingPaths = new Set(knownPaths)
  const baseName = sanitizeDocumentName(preferredName) || '未命名条目'
  let candidate = baseName
  let index = 2

  while (existingPaths.has(candidate)) {
    candidate = `${baseName} ${index}`
    index += 1
  }

  return createDocumentPath(candidate)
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

export function getComponentFileName(path: LiteWikiComponentPath): string {
  return path.slice(componentPathPrefix.length).split('/').at(-1) ?? 'Component.tsx'
}

function normalizeDocumentName(value: string): string {
  return value.trim()
}

function sanitizeDocumentName(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

function assertValidDocumentName(value: string) {
  if (value === '') {
    throw new Error('文档名称不能为空。')
  }
  if (invalidDocumentPrefixPattern.test(value)) {
    throw new Error(`文档名称不能以 $ 或 @ 开头：${value}`)
  }
  if (invalidDocumentCharacterPattern.test(value)) {
    throw new Error(`文档名称不能包含 # 或换行：${value}`)
  }
}

function normalizeComponentRelativePath(value: string): string {
  return value.trim().replace(/^\/+/, '').replace(/\\/g, '/')
}

function assertValidComponentRelativePath(value: string) {
  if (value === '') {
    throw new Error('组件路径不能为空。')
  }
  if (invalidComponentSegmentPattern.test(value)) {
    throw new Error(`无效的组件路径：${value}`)
  }
  if (!/\.(jsx|tsx)$/.test(value)) {
    throw new Error(`组件路径必须以 .jsx 或 .tsx 结尾：${value}`)
  }
  if (
    value.split('/').some((segment) => segment === '' || invalidFileCharacterPattern.test(segment))
  ) {
    throw new Error(`无效的组件路径片段：${value}`)
  }
}

function assertValidLocalStyleRelativePath(value: string) {
  if (value === '') {
    throw new Error('样式路径不能为空。')
  }
  if (invalidComponentSegmentPattern.test(value)) {
    throw new Error(`无效的样式路径：${value}`)
  }
  if (!value.endsWith(localStyleSuffix)) {
    throw new Error(`样式路径必须以 ${localStyleSuffix} 结尾：${value}`)
  }
  if (
    value.split('/').some((segment) => segment === '' || invalidFileCharacterPattern.test(segment))
  ) {
    throw new Error(`无效的样式路径片段：${value}`)
  }
}

function sanitizeComponentFileStem(value: string): string {
  const compactValue = value.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  if (compactValue === '') return ''

  const words = compactValue.split(/\s+/)
  const asciiWords = words
    .map((word) => word.replace(/[^A-Za-z0-9]/g, ''))
    .filter((word) => word !== '')

  if (asciiWords.length === 0) return ''

  return asciiWords.map((word) => word.slice(0, 1).toUpperCase() + word.slice(1)).join('')
}

function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment)
  } catch {
    return fragment
  }
}
