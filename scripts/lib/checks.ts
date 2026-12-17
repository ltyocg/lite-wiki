import type { Resource } from '@lite-wiki/core'
import { iterateRuntimeModuleRequests } from '@lite-wiki/runtime'

/** 构建阶段检查 JavaScript 资源的静态运行时模块引用是否都能被 Resource Bundle 解析。 */
export function assertRuntimeResourceReferences(records: readonly Resource[]): void {
  const recordsById = new Set(records.map((record) => record.id))

  for (const record of records) {
    for (const request of iterateRuntimeModuleRequests(record)) {
      if (!request.specifier.startsWith('$:/') || recordsById.has(request.specifier)) continue
      throw new Error(`构建产物存在无效运行时模块引用：${record.id} -> ${request.specifier}`)
    }
  }
}
