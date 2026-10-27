import { runtimeApi, type RuntimeBridgeSnapshot, type RuntimeModuleLoader } from '@lite-wiki/runtime'
import { MemoryResourceStore, type ResourceRecord, type ResourceStore } from './resources.ts'

/** 浏览器启动时使用的应用运行时上下文。 */
export type ApplicationRuntimeContext = {
  resourceStore: ResourceStore
  runtimeModuleLoader: RuntimeModuleLoader
}

let applicationRuntimeContext: ApplicationRuntimeContext | undefined

/** 读取 Runtime Bridge 并创建应用级 Resource Store 与模块加载器。 */
export function getApplicationRuntimeContext(): ApplicationRuntimeContext {
  // 惰性单例：所有调用方共享同一个 Store 和 loader，测试也能选择不触发应用初始化。
  if (!applicationRuntimeContext)
    applicationRuntimeContext = {
      resourceStore: new MemoryResourceStore(readResourceRecords(runtimeApi.readRuntimeBridge())),
      runtimeModuleLoader: runtimeApi.readRuntimeLoader(),
    }
  return applicationRuntimeContext
}

function readResourceRecords(records: RuntimeBridgeSnapshot): ResourceRecord[] {
  // 记录结构已由 Boot 校验（RuntimeBridgeSnapshot 即契约）；Runtime 刻意使用宽松的 origin 类型，
  // 不依赖 Core 的判别联合，这里只做这一层的形状适配。
  return records.map((record) => ({ ...record, origin: record.origin as ResourceRecord['origin'] }))
}
