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
  if (!catalog.read(systemMainPath)) throw new Error(`Entry module not found: ${systemMainPath}`)
  const runtimeModuleLoader = createRuntimeModuleLoader(catalog)
  runtimeInitializationApi.setRuntimeBridge(resourceRecords, runtimeModuleLoader)
  const entryModule = await runtimeModuleLoader.import(systemMainPath)
  // Core 入口导出的是启动函数而不是立即执行的结果：模块求值保持无副作用，启动时机由 Boot 决定。
  const start = entryModule.default
  if (typeof start !== 'function')
    throw new Error(`Core entry must default-export a startup function: ${systemMainPath}`)
  await start()
}

function renderBootstrapError(error: unknown): void {
  // Boot 失败时页面没有任何样式和 UI 可用，只能用最小内联样式保证错误栈可读。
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
  if (!Array.isArray(candidate.records)) throw new Error(`Invalid ${label} content.`)
  return candidate.records.map((record, index) => assertRuntimeResourceRecord(record, index))
}

function readHtmlJsonStore<T>(storeName: string, label: string): T {
  const element = document.querySelector<HTMLScriptElement>(
    `script[data-lite-wiki-store="${CSS.escape(storeName)}"][type="application/json"]`,
  )
  if (!element) throw new Error(`LiteWiki ${storeName} store not found.`)
  try {
    return JSON.parse(element.textContent ?? '{}') as T
  } catch (cause) {
    throw new Error(`Failed to parse ${label}.`, { cause })
  }
}

// Boot 是 Resource Bundle 进入运行时的第一道关口；之后所有模块都无条件信任记录结构，所以这里做完整校验。
function assertRuntimeResourceRecord(value: unknown, index: number): RuntimeResourceRecord {
  if (!value || typeof value !== 'object') throw new Error(`Invalid Resource Bundle record ${index + 1}.`)
  const record = value as Partial<RuntimeResourceRecord>
  if (
    typeof record.id !== 'string' ||
    !record.content ||
    typeof record.content !== 'object' ||
    typeof record.content.mimeType !== 'string' ||
    typeof record.content.data !== 'string' ||
    !record.fields ||
    typeof record.fields !== 'object' ||
    Array.isArray(record.fields) ||
    !record.origin ||
    typeof record.origin !== 'object' ||
    typeof record.origin.kind !== 'string' ||
    !['bundled', 'document', 'ephemeral'].includes(record.layer ?? '')
  ) {
    throw new Error(`Invalid Resource Bundle record ${index + 1}: ${String(record.id ?? '')}`)
  }
  return record as RuntimeResourceRecord
}
