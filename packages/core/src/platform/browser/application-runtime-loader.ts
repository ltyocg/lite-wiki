import { readRuntimeBridge } from '@lite-wiki/runtime-bridge'
import {
  createRecordCatalog,
  createRuntimeModuleLoader,
  type RuntimeModuleLoader,
  type RuntimeResourceRecord,
} from '../runtime-loader.ts'

/** 创建应用启动阶段使用的 Runtime Loader；Worker 和通用运行时不依赖这个适配器。 */
export function createApplicationRuntimeLoader(): RuntimeModuleLoader {
  const bridge = readRuntimeBridge()
  return createRuntimeModuleLoader(createRecordCatalog(readRuntimeRecords(bridge.records)))
}

function readRuntimeRecords(records: readonly unknown[]): RuntimeResourceRecord[] {
  return records.map((value, index) => {
    if (!value || typeof value !== 'object') throw new Error(`Runtime Bridge 第 ${index + 1} 条资源记录无效。`)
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
      throw new Error(`Runtime Bridge 第 ${index + 1} 条资源记录无效：${String(record.id ?? '')}`)
    }
    return record as RuntimeResourceRecord
  })
}
