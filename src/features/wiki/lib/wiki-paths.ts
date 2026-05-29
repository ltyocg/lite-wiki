export type LiteWikiDocumentPath = `doc:${string}`
export type LiteWikiComponentPath = `@:/components/${string}`

const documentPathPrefix = 'doc:'
const componentPathPrefix = '@:/components/'
const documentIdPattern = /^[A-Za-z0-9]+$/
const randomAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

export function createDocumentPath(id: string): LiteWikiDocumentPath {
  if (!documentIdPattern.test(id)) {
    throw new Error(`无效的文档 ID：${id}`)
  }

  return `${documentPathPrefix}${id}` as LiteWikiDocumentPath
}

export function isDocumentPath(value: string): value is LiteWikiDocumentPath {
  return parseDocumentReference(value) !== null
}

export function createComponentPath(id: string): LiteWikiComponentPath {
  if (!documentIdPattern.test(id)) {
    throw new Error(`无效的组件 ID：${id}`)
  }

  return `${componentPathPrefix}${id}` as LiteWikiComponentPath
}

export function parseComponentReference(value: string): {
  id: string
  path: LiteWikiComponentPath
} | null {
  if (!value.startsWith(componentPathPrefix)) return null

  const id = value.slice(componentPathPrefix.length)
  if (!documentIdPattern.test(id)) return null

  return {
    id,
    path: createComponentPath(id),
  }
}

export function parseDocumentReference(value: string): {
  fragment: string | null
  id: string
  path: LiteWikiDocumentPath
} | null {
  if (!value.startsWith(documentPathPrefix)) return null

  const [pathValue, fragment] = value.split('#', 2)
  const id = pathValue.slice(documentPathPrefix.length)
  if (!documentIdPattern.test(id)) return null

  return {
    fragment: fragment ? decodeFragment(fragment) : null,
    id,
    path: createDocumentPath(id),
  }
}

export function createShortDocumentId(knownIds: Iterable<string>, length = 8): string {
  const existingIds = new Set(knownIds)

  for (let attempt = 0; attempt < 128; attempt += 1) {
    const nextId = randomString(length)
    if (!existingIds.has(nextId)) {
      return nextId
    }
  }

  throw new Error('无法生成唯一文档 ID。')
}

function randomString(length: number): string {
  const bytes = new Uint8Array(length)
  globalThis.crypto.getRandomValues(bytes)
  let output = ''

  for (const value of bytes) {
    output += randomAlphabet[value % randomAlphabet.length]
  }

  return output
}

function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment)
  } catch {
    return fragment
  }
}
