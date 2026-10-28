import {
  createRecordCatalog,
  createRuntimeModuleLoader,
  materializeRuntimeResourceSnapshot,
  type RuntimeResourcePackageEntry,
  type RuntimeResourcePackageRecord,
  type RuntimeResourceRecord,
  type RuntimeResourceSnapshot,
  systemMainPath,
} from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'

const liteWikiDataAttribute = 'data-lite-wiki'
const resourceSnapshotStoreName = 'store'

try {
  await startLiteWiki()
} catch (e) {
  renderBootstrapError(e)
}

async function startLiteWiki(): Promise<void> {
  const resourceSnapshot = readResourceSnapshot()
  const resourceRecords = materializeRuntimeResourceSnapshot(resourceSnapshot)
  const catalog = createRecordCatalog(resourceRecords)
  if (!catalog.read(systemMainPath)) throw new Error(`Entry module not found: ${systemMainPath}`)
  const runtimeModuleLoader = createRuntimeModuleLoader(catalog)
  runtimeInitializationApi.setRuntimeBridge(resourceSnapshot, runtimeModuleLoader)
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

function readResourceSnapshot(): RuntimeResourceSnapshot {
  const label = 'LiteWiki Resource Snapshot'
  const candidate = readHtmlJsonStore<unknown>(resourceSnapshotStoreName, label)
  if (!Array.isArray(candidate)) throw new Error(`Invalid ${label} content.`)
  const roots = candidate.map((value, index) =>
    isRuntimeResourcePackageCandidate(value)
      ? assertRuntimeResourcePackageRecord(value, index)
      : assertRuntimeResourceRecord(value, index),
  )
  const packageVariants = new Set<string>()
  for (const root of roots) {
    if (!isRuntimeResourcePackageRecord(root)) continue
    const key = `${root.id}\u0000${root.variant}`
    if (packageVariants.has(key)) throw new Error(`Duplicate resource package: ${key}`)
    packageVariants.add(key)
  }
  return roots
}

function readHtmlJsonStore<T>(storeName: string, label: string): T {
  const element = document.querySelector<HTMLScriptElement>(
    `script[${liteWikiDataAttribute}="${CSS.escape(storeName)}"][type="application/json"]`,
  )
  if (!element) throw new Error(`LiteWiki ${storeName} store not found.`)
  try {
    return JSON.parse(element.textContent ?? '{}') as T
  } catch (cause) {
    throw new Error(`Failed to parse ${label}.`, { cause })
  }
}

// Boot 是物理 Resource Snapshot 进入运行时的第一道关口；之后所有模块都无条件信任结构，所以这里做完整校验。
function assertRuntimeResourceRecord(value: unknown, index: number): RuntimeResourceRecord {
  if (!value || typeof value !== 'object') throw new Error(`Invalid Resource Snapshot resource ${index + 1}.`)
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
    !['original', 'shadow'].includes(record.variant ?? '') ||
    typeof record.editable !== 'boolean' ||
    (record.variant === 'shadow' && !record.editable)
  ) {
    throw new Error(`Invalid Resource Snapshot resource ${index + 1}: ${String(record.id ?? '')}`)
  }
  return record as RuntimeResourceRecord
}

function isRuntimeResourcePackageCandidate(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && 'package' in value)
}

function isRuntimeResourcePackageRecord(
  value: RuntimeResourceRecord | RuntimeResourcePackageRecord,
): value is RuntimeResourcePackageRecord {
  return isRuntimeResourcePackageCandidate(value)
}

function assertRuntimeResourcePackageRecord(value: unknown, index: number): RuntimeResourcePackageRecord {
  if (!value || typeof value !== 'object') throw new Error(`Invalid Resource Package record ${index + 1}.`)
  const record = value as Partial<RuntimeResourcePackageRecord>
  if (
    typeof record.id !== 'string' ||
    !record.package ||
    typeof record.package !== 'object' ||
    !['original', 'shadow'].includes(record.variant ?? '') ||
    typeof record.editable !== 'boolean' ||
    (record.variant === 'shadow' && !record.editable) ||
    !Array.isArray(record.entries)
  ) {
    throw new Error(`Invalid Resource Package record ${index + 1}: ${String(record.package?.id ?? '')}`)
  }
  return {
    id: record.id,
    package: record.package,
    variant: record.variant,
    editable: record.editable,
    entries: record.entries.map((entry, entryIndex) => assertRuntimeResourcePackageEntry(entry, index, entryIndex)),
  } as RuntimeResourcePackageRecord
}

function assertRuntimeResourcePackageEntry(
  value: unknown,
  packageIndex: number,
  entryIndex: number,
): RuntimeResourcePackageEntry {
  if (!value || typeof value !== 'object') {
    throw new Error(`Invalid Resource Package entry ${packageIndex + 1}.${entryIndex + 1}.`)
  }
  const entry = value as Partial<RuntimeResourcePackageEntry>
  if (
    typeof entry.id !== 'string' ||
    !entry.content ||
    typeof entry.content !== 'object' ||
    typeof entry.content.mimeType !== 'string' ||
    typeof entry.content.data !== 'string' ||
    !entry.fields ||
    typeof entry.fields !== 'object' ||
    Array.isArray(entry.fields)
  ) {
    throw new Error(`Invalid Resource Package entry ${packageIndex + 1}.${entryIndex + 1}: ${String(entry.id ?? '')}`)
  }
  return entry as RuntimeResourcePackageEntry
}
