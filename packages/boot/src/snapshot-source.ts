import type { SnapshotSource } from './bootstrap.ts'

const standaloneSnapshot: SnapshotSource = (embedded) => embedded
const strongWikiEtag = /^"[\x21\x23-\x7e]+"$/
const systemResourceId = /^\$:\/(?:core|plugins|dependencies)(?:\/|$)/
const systemBundleTypes = new Set(['core', 'plugin', 'dependency'])

/** 在线连接协议只在这里解释；file: 和未标记页面不会发请求。 */
export function selectSnapshotSource(document: Document): SnapshotSource {
  const marker = document.querySelector<HTMLMetaElement>('head > meta[name="lite-wiki-server"]')
  if (!marker || !/^https?:$/.test(document.location.protocol)) return standaloneSnapshot

  return async (embedded) => {
    const response = await fetch(new URL('/api/v1/wiki', document.URL), {
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000)
    })
    if (!response.ok) throw new Error(`Failed to load the server Wiki (${response.status}). Reload to retry.`)
    const etag = response.headers.get('ETag')
    if (!etag || !strongWikiEtag.test(etag)) throw new Error('Invalid server Wiki ETag.')
    const editable: unknown = await response.json()
    assertEditableSnapshot(editable, embedded)
    marker.content = etag
    return [...embedded, ...editable]
  }
}

/** 校验传输形状，不让在线内容替换任何已嵌入的资源；领域校验由协议对端负责。 */
function assertEditableSnapshot(value: unknown, embedded: readonly unknown[]): asserts value is readonly unknown[] {
  const invalid = () => new Error('Invalid server Wiki snapshot.')
  if (!Array.isArray(value)) throw invalid()
  const occupied = new Set<unknown>()
  for (const item of embedded) {
    if (!isObject(item)) continue
    occupied.add(item.id)
    if (Array.isArray(item.entries)) for (const entry of item.entries) if (isObject(entry)) occupied.add(entry.id)
  }
  const assertItem = (item: unknown, allowBundle: boolean) => {
    if (
      !isObject(item) ||
      typeof item.id !== 'string' ||
      !item.id ||
      /[\r\n\0]/.test(item.id) ||
      systemResourceId.test(item.id) ||
      occupied.has(item.id) ||
      (item.readonly !== undefined && item.readonly !== false)
    ) {
      throw invalid()
    }
    occupied.add(item.id)
    if ('bundleType' in item) {
      if (
        !allowBundle ||
        typeof item.bundleType !== 'string' ||
        !item.bundleType.trim() ||
        systemBundleTypes.has(item.bundleType) ||
        'moduleAliases' in item ||
        !Array.isArray(item.entries)
      )
        throw invalid()
      for (const entry of item.entries) assertItem(entry, false)
      return
    }
    if (
      !isObject(item.content) ||
      typeof item.content.data !== 'string' ||
      typeof item.content.mimeType !== 'string' ||
      (item.fields !== undefined && !isObject(item.fields))
    )
      throw invalid()
  }
  for (const item of value) assertItem(item, true)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
