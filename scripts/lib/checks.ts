import { type ResourceRecord } from '@lite-wiki/core'
import { collectModuleRequests } from '@lite-wiki/runtime'

export function assertNoDuplicateVirtualPaths(paths: string[]): void {
  const seen = new Set<string>()
  for (const virtualPath of paths) {
    if (seen.has(virtualPath)) throw new Error(`发现重复的虚拟路径: ${virtualPath}`)
    seen.add(virtualPath)
  }
}

/** 构建阶段检查 JavaScript 资源的静态运行时模块引用是否都能被 Resource Bundle 解析。 */
export function assertRuntimeResourceReferences(records: readonly ResourceRecord[]): void {
  const recordsById = new Set(records.map((record) => record.id))

  for (const record of records) {
    if (record.content.kind !== 'text' || !isJavaScriptMimeType(record.content.mimeType)) continue
    for (const request of collectModuleRequests(record.content.text)) {
      if (!request.specifier.startsWith('$:/') || recordsById.has(request.specifier)) continue
      throw new Error(`构建产物存在无效运行时模块引用：${record.id} -> ${request.specifier}`)
    }
  }
}

function isJavaScriptMimeType(mimeType: string): boolean {
  return mimeType === 'application/javascript' || mimeType === 'text/javascript'
}
