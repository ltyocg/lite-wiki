import {
  createRecordCatalog,
  createRuntimeModuleLoader,
  type RuntimeResourceRecord,
  systemMainPath,
} from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'

try {
  await startLiteWiki()
} catch (e) {
  renderBootstrapError(e)
}

async function startLiteWiki(): Promise<void> {
  const resourceRecords = readResourceBundleRecords()
  const catalog = createRecordCatalog(resourceRecords)
  if (!catalog.read(systemMainPath)) throw new Error(`未找到入口模块 ${systemMainPath}`)
  runtimeInitializationApi.publishRuntimeBridge({ records: resourceRecords })
  const runtimeModuleLoader = createRuntimeModuleLoader(catalog)
  runtimeInitializationApi.publishRuntimeEnvironment({ loader: runtimeModuleLoader })
  const entryModule = await runtimeModuleLoader.import(systemMainPath)
  if (isPromiseLike(entryModule.default)) await entryModule.default
}

function renderBootstrapError(error: unknown): void {
  console.error(error)
  const pre = document.createElement('pre')
  pre.attributeStyleMap.set('white-space', 'pre-wrap')
  pre.attributeStyleMap.set('font-family', 'ui-monospace, SFMono-Regular, Consolas, monospace')
  pre.textContent = error instanceof Error ? (error.stack ?? error.message) : String(error)
  document.body.appendChild(pre)
}

function readResourceBundleRecords(): RuntimeResourceRecord[] {
  const label = 'LiteWiki Resource Bundle'
  const candidate = readHtmlJsonStore<{ records?: unknown }>('resource-bundle', label)
  if (!Array.isArray(candidate.records)) throw new Error(`${label} 内容无效。`)
  return candidate.records.map((record, index) => assertRuntimeResourceRecord(record, index))
}

function readHtmlJsonStore<T>(storeName: string, label: string): T {
  const element = document.querySelector<HTMLScriptElement>(
    `script[data-lite-wiki-store="${CSS.escape(storeName)}"][type="application/json"]`,
  )
  if (!element) throw new Error(`未找到 LiteWiki ${storeName} 数据包。`)
  try {
    return JSON.parse(element.textContent ?? '{}') as T
  } catch (cause) {
    throw new Error(`${label}解析失败。`, { cause })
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
