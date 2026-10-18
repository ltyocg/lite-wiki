import { publishRuntimeBridge, type RuntimeResourceRecord, selectEffectiveRecords } from '@lite-wiki/runtime-bridge'

const resourceSeedStoreName = 'resource-seed'
const resourceSeedSchemaVersion = 1
const systemMainPath = '$:/core/main.js'

export function startHtmlRuntime(): string {
  const resourceRecords = readResourceSeedRecords()
  const effectiveRecords = selectEffectiveRecords(resourceRecords)
  const entryRecord = effectiveRecords.find((record) => record.id === systemMainPath)
  if (!entryRecord) throw new Error(`未找到入口模块 ${systemMainPath}`)

  const dependencyRecords = effectiveRecords.filter((record) => record.origin.kind === 'dependency')
  const moduleUrls = createModuleUrls(dependencyRecords)

  publishRuntimeBridge({
    records: resourceRecords,
    schemaVersion: resourceSeedSchemaVersion,
  })

  installImportMap(createRuntimeImportMap(dependencyRecords, moduleUrls))

  return createModuleUrl(entryRecord)
}

export function createRuntimeImportMap(
  dependencyRecords: readonly RuntimeResourceRecord[],
  moduleUrls: Readonly<Record<string, string>>,
): Record<string, string> {
  const imports = new Map<string, { id: string; url: string }>()
  for (const record of dependencyRecords) {
    const url = moduleUrls[record.id]
    if (!url) continue
    setImport(imports, record.id, url, record.id)
    const moduleAlias = typeof record.fields.moduleAlias === 'string' ? record.fields.moduleAlias : null
    if (moduleAlias) setImport(imports, moduleAlias, url, record.id)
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

function installImportMap(imports: Readonly<Record<string, string>>): void {
  const importMapElement = document.createElement('script')
  importMapElement.type = 'importmap'
  importMapElement.textContent = JSON.stringify({ imports })
  document.head.appendChild(importMapElement)
  document.head.removeChild(importMapElement)
}

function createModuleUrl(record: RuntimeResourceRecord): string {
  return URL.createObjectURL(new Blob([record.content.text], { type: record.content.mimeType }))
}

function createModuleUrls(records: readonly RuntimeResourceRecord[]): Record<string, string> {
  const moduleUrls: Record<string, string> = {}
  for (const record of records) {
    moduleUrls[record.id] = createModuleUrl(record)
  }
  return moduleUrls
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
