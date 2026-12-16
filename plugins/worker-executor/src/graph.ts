import type { StoreReader } from '@lite-wiki/core'
import {
  isJavaScriptModule,
  isTextMimeType,
  iterateModuleRequests,
  type ModuleResource,
  resolveModuleResourceId,
  runtimeCompilerResourceId,
  runtimeResolverAttributeKey
} from '@lite-wiki/runtime'
import { workerEntryId } from './protocol.ts'

export type WorkerTaskDirectory = {
  entry: string
  modules: readonly string[]
  aliases: Readonly<Record<string, string>>
}

export function collectTaskGraph(resourceStore: StoreReader, directory: WorkerTaskDirectory) {
  const roots = [directory.entry, ...directory.modules].sort()
  const reachable = new Set([workerEntryId, runtimeCompilerResourceId])
  const records: ModuleResource[] = []
  const usedAliases = new Map<string, string>()
  const catalog = {
    read: (id: string) => resourceStore.getResource(id),
    resolve: (specifier: string) => {
      const id = Object.hasOwn(directory.aliases, specifier) ? directory.aliases[specifier] : undefined
      if (!id) return null
      usedAliases.set(specifier, id)
      return resourceStore.getResource(id)
    }
  }
  const visit = (id: string) => {
    if (reachable.has(id)) return
    reachable.add(id)
    const record = catalog.read(id)
    if (!record || !isTextMimeType(record.content.mimeType)) return
    records.push({ id, content: record.content })
    const { data, mimeType } = record.content
    if (!isJavaScriptModule(mimeType)) return
    for (const { attributes, specifier } of iterateModuleRequests(data)) {
      const target =
        attributes[runtimeResolverAttributeKey] === undefined
          ? resolveModuleResourceId(catalog, id, specifier, attributes.type !== undefined)
          : specifier
      if (target) visit(target)
    }
  }
  // 静态和字面量动态导入都属于闭包；未被 Worker 引用的浏览器模块不跨线程传输。
  for (const id of roots) visit(id)
  const moduleAliases = Object.fromEntries([...usedAliases].sort(([left], [right]) => left.localeCompare(right)))
  return {
    identity: JSON.stringify([roots, records.map(({ id }) => id), moduleAliases]),
    moduleAliases,
    reachable,
    records
  }
}

export function requireTextResource(resourceStore: StoreReader, id: string): string {
  const resource = resourceStore.getResource(id)
  if (!resource || !isTextMimeType(resource.content.mimeType)) {
    throw new Error(`Worker resource not found: ${id}`)
  }
  return resource.content.data
}
