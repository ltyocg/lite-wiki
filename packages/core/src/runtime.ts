import { runtimeApi, type RuntimeModuleLoader } from '@lite-wiki/runtime'
import { ResourceStore } from './resources.ts'

/** 浏览器启动时使用的应用运行时上下文。 */
export interface ApplicationRuntimeContext {
  resourceStore: ResourceStore
  runtimeModuleLoader: RuntimeModuleLoader
}

let initializedApplicationRuntimeContext: ApplicationRuntimeContext | undefined

/** 应用级 Resource Store 与模块加载器；所有调用方共享同一个实例。 */
export const applicationRuntimeContext: ApplicationRuntimeContext = {
  get resourceStore() {
    return getInitializedApplicationRuntimeContext().resourceStore
  },
  get runtimeModuleLoader() {
    return getInitializedApplicationRuntimeContext().runtimeModuleLoader
  }
}

function getInitializedApplicationRuntimeContext(): ApplicationRuntimeContext {
  return (initializedApplicationRuntimeContext ??= {
    resourceStore: ResourceStore.fromSnapshot(runtimeApi.readRuntimeBridge()),
    runtimeModuleLoader: runtimeApi.readRuntimeLoader()
  })
}
