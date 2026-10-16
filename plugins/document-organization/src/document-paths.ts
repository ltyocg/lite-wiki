import { createHostedResourceUri, parseResourceUri } from '@lite-wiki/core'
import type { LiteWikiDocumentPath } from '@lite-wiki/wiki-domain/wiki-paths.ts'

export type { LiteWikiDocumentPath } from '@lite-wiki/wiki-domain/wiki-paths.ts'

const invalidDocumentPrefixPattern = /^[$@]/
const invalidDocumentCharacterPattern = /[#?\\\r\n]/

export function createDocumentPath(name: string): LiteWikiDocumentPath {
  const normalizedName = normalizeDocumentName(name)
  assertValidDocumentName(normalizedName)
  return normalizedName
}

export function createDocumentSlug(name: string): string {
  const normalizedName = normalizeDocumentName(name)
  assertValidDocumentName(normalizedName)
  if (normalizedName.includes('/')) {
    throw new Error(`文档 slug 不能包含路径分隔符：${normalizedName}`)
  }
  return normalizedName
}

export function normalizeDocumentTitle(title: string): string {
  const normalizedTitle = title.trim()
  if (normalizedTitle === '') {
    throw new Error('文档标题不能为空。')
  }
  return normalizedTitle
}

export function getDocumentSlug(path: LiteWikiDocumentPath): string {
  return path.split('/').at(-1) ?? path
}

export function parseDocumentReference(value: string): {
  fragment: string | null
  path: LiteWikiDocumentPath
} | null {
  const [pathValue, fragment] = value.split('#', 2)
  if (!pathValue || (pathValue.startsWith('lw://') && parseResourceUri(pathValue)?.host !== 'home')) return null

  const resourcePath = parseResourceUri(pathValue)
  try {
    return {
      fragment: fragment ? decodeFragment(fragment) : null,
      path: createDocumentPath(resourcePath?.path ?? pathValue),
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

function normalizeDocumentName(value: string): string {
  return value.trim()
}

function sanitizeDocumentName(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

function assertValidDocumentName(value: string) {
  if (value === '') throw new Error('文档名称不能为空。')
  if (invalidDocumentPrefixPattern.test(value)) throw new Error(`文档名称不能以 $ 或 @ 开头：${value}`)
  if (invalidDocumentCharacterPattern.test(value)) throw new Error(`文档名称不能包含 # 或换行：${value}`)
}

function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment)
  } catch {
    return fragment
  }
}

export function createDocumentReferenceUri(path: LiteWikiDocumentPath): string {
  return createHostedResourceUri('home', path)
}
