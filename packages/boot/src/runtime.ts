import {
  createRecordCatalog,
  createRuntimeModuleLoader,
  publishRuntimeBridge,
  publishRuntimeEnvironment,
  type RuntimeResourceRecord,
} from '@lite-wiki/runtime'

const resourceBundleStoreName = 'resource-bundle'
const resourceBundleSchemaVersion = 2
const systemMainPath = '$:/core/main.js'

export async function startHtmlRuntime(): Promise<void> {
  const resourceRecords = readResourceBundleRecords()
  const catalog = createRecordCatalog(resourceRecords)
  if (!catalog.read(systemMainPath)) throw new Error(`未找到入口模块 ${systemMainPath}`)

  publishRuntimeBridge({
    records: resourceRecords,
    schemaVersion: resourceBundleSchemaVersion,
  })

  const runtimeModuleLoader = createRuntimeModuleLoader(catalog)
  publishRuntimeEnvironment({ loader: runtimeModuleLoader })
  const entryModule = await runtimeModuleLoader.import(systemMainPath)
  if (isPromiseLike(entryModule.default)) await entryModule.default
}

function readResourceBundleRecords(): RuntimeResourceRecord[] {
  const candidate = readHtmlJsonStore<{ records?: unknown; schemaVersion?: unknown }>(
    resourceBundleStoreName,
    'LiteWiki Resource Bundle',
  )
  if (candidate.schemaVersion !== resourceBundleSchemaVersion || !Array.isArray(candidate.records)) {
    throw new Error('LiteWiki Resource Bundle 内容无效。')
  }
  return candidate.records.map((record, index) => assertRuntimeResourceRecord(record, index))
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
  if (!value || typeof value !== 'object') throw new Error(`Resource Bundle 第 ${index + 1} 条记录无效。`)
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
    !['bundled', 'document', 'ephemeral'].includes(record.layer ?? '')
  ) {
    throw new Error(`Resource Bundle 第 ${index + 1} 条记录无效：${String(record.id ?? '')}`)
  }
  return record as RuntimeResourceRecord
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    value !== undefined &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}
