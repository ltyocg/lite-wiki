import { runtimeApi, type RuntimeModuleLoader } from '@lite-wiki/runtime'
import { MemoryResourceStore, type ResourceRecord, type ResourceStore } from './resources.ts'

/** 浏览器启动时使用的应用运行时上下文。 */
export type ApplicationRuntimeContext = {
  resourceStore: ResourceStore
  runtimeModuleLoader: RuntimeModuleLoader
}

let applicationRuntimeContext: ApplicationRuntimeContext | undefined

/** 读取 Runtime Bridge 并创建应用级 Resource Store 与模块加载器。 */
export function getApplicationRuntimeContext(): ApplicationRuntimeContext {
  if (!applicationRuntimeContext) applicationRuntimeContext = createApplicationRuntimeContext()
  return applicationRuntimeContext
}

function createApplicationRuntimeContext(): ApplicationRuntimeContext {
  const bridge = runtimeApi.readRuntimeBridge()
  return {
    resourceStore: new MemoryResourceStore(readResourceRecords(bridge.records)),
    runtimeModuleLoader: runtimeApi.readRuntimeEnvironment().loader,
  }
}

function readResourceRecords(records: readonly unknown[]): ResourceRecord[] {
  return records.map((value, index) => {
    if (!value || typeof value !== 'object') {
      throw new Error(`Runtime Bridge 第 ${index + 1} 条资源记录无效。`)
    }
    return value as ResourceRecord
  })
}
