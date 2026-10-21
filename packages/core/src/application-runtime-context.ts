import { readRuntimeEnvironment, runtimeGlobalApi, type RuntimeModuleLoader } from '@lite-wiki/runtime'
import type { ResourceStore } from './resource-store.ts'
import { MemoryResourceStore } from './resource-store.ts'
import type { ResourceRecord } from './resources.ts'

export type ApplicationRuntimeContext = {
  resourceStore: ResourceStore
  runtimeModuleLoader: RuntimeModuleLoader
}
let applicationRuntimeContext: ApplicationRuntimeContext | undefined

export function getApplicationRuntimeContext(): ApplicationRuntimeContext {
  if (!applicationRuntimeContext) applicationRuntimeContext = createApplicationRuntimeContext()
  return applicationRuntimeContext
}

function createApplicationRuntimeContext(): ApplicationRuntimeContext {
  const bridge = runtimeGlobalApi.readRuntimeBridge()
  const resourceStore = new MemoryResourceStore(readResourceRecords(bridge.records))
  const runtimeModuleLoader = readRuntimeEnvironment().loader
  return { resourceStore, runtimeModuleLoader }
}

function readResourceRecords(records: readonly unknown[]) {
  return records.map((value, index) => {
    if (!value || typeof value !== 'object') {
      throw new Error(`Runtime Bridge 第 ${index + 1} 条资源记录无效。`)
    }
    return value as ResourceRecord
  })
}
