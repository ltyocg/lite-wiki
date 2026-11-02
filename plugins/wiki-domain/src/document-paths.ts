import { createWikiDomainError } from './domain-errors.ts'

const invalidDocumentPrefixPattern = /^[$@]/
const invalidDocumentCharacterPattern = /[#?\\\r\n]/

export function createDocumentPath(name: string): string {
  const normalizedName = normalizeDocumentName(name)
  assertValidDocumentName(normalizedName)
  return normalizedName
}

export function createDocumentSlug(name: string): string {
  const normalizedName = normalizeDocumentName(name)
  assertValidDocumentName(normalizedName)
  if (normalizedName.includes('/')) {
    throw createWikiDomainError(
      `Document slug cannot contain path separators: ${normalizedName}`,
      'documentSlugSeparator',
      { value: normalizedName }
    )
  }
  return normalizedName
}

export function normalizeDocumentTitle(title: string): string {
  const normalizedTitle = title.trim()
  if (normalizedTitle === '') {
    throw new Error('Document title cannot be empty.')
  }
  return normalizedTitle
}

export function getDocumentSlug(path: string): string {
  return path.split('/').at(-1) ?? path
}

export function parseDocumentReference(value: string): {
  fragment: string | null
  path: string
} | null {
  const [pathValue, fragment] = value.split('#', 2)
  if (!pathValue || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(pathValue)) return null
  try {
    return {
      fragment: fragment ? decodeFragment(fragment) : null,
      path: createDocumentPath(pathValue)
    }
  } catch {
    return null
  }
}

export function createUniqueDocumentPath(knownPaths: Iterable<string>, preferredName: string): string {
  const existingPaths = new Set(knownPaths)
  const baseName = sanitizeDocumentName(preferredName)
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
  if (value === '') throw createWikiDomainError('Document name cannot be empty.', 'documentNameEmpty')
  if (invalidDocumentPrefixPattern.test(value)) {
    throw createWikiDomainError(`Document name cannot start with $ or @: ${value}`, 'documentNameInvalidPrefix', {
      value
    })
  }
  if (invalidDocumentCharacterPattern.test(value)) {
    throw createWikiDomainError(
      `Document name cannot contain # or line breaks: ${value}`,
      'documentNameInvalidCharacters',
      { value }
    )
  }
}

function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment)
  } catch {
    return fragment
  }
}
