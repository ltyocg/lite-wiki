import { publishRuntimeBridge } from '@lite-wiki/runtime-bridge'

const resourceSeedStoreName = 'resource-seed'
const resourceSeedSchemaVersion = 1
const systemMainPath = '$:/core/main.js'

type RuntimeResourceRecord = {
  id: string
  content: {
    kind: 'text'
    mimeType: string
    text: string
  }
  fields: Readonly<Record<string, unknown>>
  origin: { kind: string; [key: string]: unknown }
  persistence: 'seed' | 'document' | 'ephemeral'
  createdAt?: string
  updatedAt?: string
}

export function startHtmlRuntime(): string {
  const resourceRecords = readResourceSeedRecords()
  const effectiveRecords = readEffectiveRecords(resourceRecords)
  const moduleUrls = createModuleUrls(effectiveRecords)

  publishRuntimeBridge({
    moduleUrls,
    records: resourceRecords,
    schemaVersion: resourceSeedSchemaVersion,
  })

  const importableRecords = effectiveRecords.filter(isImportableRecord)
  installImportMap(createRuntimeImportMap(importableRecords, moduleUrls))

  const entryUrl = moduleUrls[systemMainPath]
  if (!entryUrl) throw new Error(`未找到入口模块 ${systemMainPath}`)
  return entryUrl
}

export function createRuntimeImportMap(
  records: readonly RuntimeResourceRecord[],
  componentUrls: Readonly<Record<string, string>>,
): Record<string, string> {
  const imports = new Map<string, { id: string; url: string }>()
  for (const record of records) {
    const url = componentUrls[record.id]
    if (!url) continue
    if (record.id.startsWith('$:/')) setImport(imports, record.id, url, record.id)
    const moduleAlias = typeof record.fields.moduleAlias === 'string' ? record.fields.moduleAlias : null
    if (moduleAlias && (record.origin.kind === 'dependency' || record.id.startsWith('$:/'))) {
      setImport(imports, moduleAlias, url, record.id)
    }
  }
  return Object.fromEntries([...imports].map(([specifier, entry]) => [specifier, entry.url]))
}

function readResourceSeedRecords(): RuntimeResourceRecord[] {
  const candidate = readHtmlJsonStore<{ records?: unknown; schemaVersion?: unknown }>(
    resourceSeedStoreName,
    'LiteWiki Resource Seed',
  )
  if (candidate.schemaVersion !== resourceSeedSchemaVersion || !Array.isArray(candidate.records)) {
    throw new Error('LiteWiki Resource Seed 内容无效。')
  }
  return candidate.records.map((record, index) => assertRuntimeResourceRecord(record, index))
}

function readEffectiveRecords(records: readonly RuntimeResourceRecord[]): RuntimeResourceRecord[] {
  const variants = new Map<string, Map<RuntimeResourceRecord['persistence'], RuntimeResourceRecord>>()
  for (const record of records) {
    const byPersistence = variants.get(record.id) ?? new Map()
    if (byPersistence.has(record.persistence)) throw new Error(`资源记录重复：${record.id} (${record.persistence})`)
    byPersistence.set(record.persistence, record)
    variants.set(record.id, byPersistence)
  }

  const effective: RuntimeResourceRecord[] = []
  for (const byPersistence of variants.values()) {
    const record = byPersistence.get('ephemeral') ?? byPersistence.get('document') ?? byPersistence.get('seed')
    if (record) effective.push(record)
  }
  return effective
}

function installImportMap(imports: Readonly<Record<string, string>>): void {
  const importMapElement = document.createElement('script')
  importMapElement.type = 'importmap'
  importMapElement.textContent = JSON.stringify({ imports })
  document.head.appendChild(importMapElement)
  document.head.removeChild(importMapElement)
}

function createImportableComponentUrl(record: RuntimeResourceRecord): string {
  return URL.createObjectURL(new Blob([record.content.text], { type: record.content.mimeType }))
}

function createModuleUrls(records: readonly RuntimeResourceRecord[]): Record<string, string> {
  const moduleUrls: Record<string, string> = {}
  for (const record of records.filter(isImportableRecord)) {
    moduleUrls[record.id] = createImportableComponentUrl(record)
  }
  return moduleUrls
}

function isImportableRecord(record: RuntimeResourceRecord): boolean {
  return (
    record.content.mimeType === 'application/javascript' ||
    record.content.mimeType === 'application/json' ||
    record.content.mimeType === 'text/css' ||
    record.content.mimeType === 'text/plain'
  )
}

function setImport(
  imports: Map<string, { id: string; url: string }>,
  specifier: string,
  url: string,
  id: string,
): void {
  const existing = imports.get(specifier)
  if (existing && existing.url !== url) {
    throw new Error(`模块导入别名冲突：${specifier} 同时指向 ${existing.id} 和 ${id}`)
  }
  imports.set(specifier, { id, url })
}

function readHtmlJsonStore<T>(storeName: string, label: string): T {
  const element = [...document.querySelectorAll<HTMLScriptElement>('script')].find(
    (candidate) => candidate.type === 'application/json' && candidate.dataset.liteWikiStore === storeName,
  )
  if (!element) throw new Error(`未找到 LiteWiki ${storeName} 数据包。`)

  try {
    return JSON.parse(element.textContent ?? '{}') as T
  } catch (error) {
    throw new Error(`${label}解析失败。`, { cause: error })
  }
}

function assertRuntimeResourceRecord(value: unknown, index: number): RuntimeResourceRecord {
  if (!value || typeof value !== 'object') throw new Error(`Resource Seed 第 ${index + 1} 条记录无效。`)
  const record = value as Partial<RuntimeResourceRecord>
  if (
    typeof record.id !== 'string' ||
    !record.content ||
    typeof record.content !== 'object' ||
    (record.content as { kind?: unknown }).kind !== 'text' ||
    typeof (record.content as { mimeType?: unknown }).mimeType !== 'string' ||
    typeof (record.content as { text?: unknown }).text !== 'string' ||
    !record.fields ||
    typeof record.fields !== 'object' ||
    Array.isArray(record.fields) ||
    !record.origin ||
    typeof record.origin !== 'object' ||
    typeof (record.origin as { kind?: unknown }).kind !== 'string' ||
    !['seed', 'document', 'ephemeral'].includes(record.persistence ?? '')
  ) {
    throw new Error(`Resource Seed 第 ${index + 1} 条记录无效：${String(record.id ?? '')}`)
  }
  return record as RuntimeResourceRecord
}
