import {
  defineSharedObjectKey,
  getOrCreateGlobalSharedObjectRegistry,
  runtimeApi,
  type RuntimeModuleLoader,
} from '@lite-wiki/runtime'
import { connectRuntimeResourceStore, type RuntimeResourceConnection } from './hot-reload.ts'
import { ResourceStore } from './resources.ts'

/** 浏览器启动时使用的应用运行时上下文。 */
export interface ApplicationRuntimeContext {
  resourceStore: ResourceStore
  runtimeModuleLoader: RuntimeModuleLoader
  hotUpdates: RuntimeResourceConnection
}

const applicationRuntimeContextKey = defineSharedObjectKey<ApplicationRuntimeContext>(
  'lite-wiki.application-runtime-context',
)

/** 应用级 Resource Store 与模块加载器；所有调用方共享同一个实例。 */
export const applicationRuntimeContext: ApplicationRuntimeContext = {
  get resourceStore() {
    return getInitializedApplicationRuntimeContext().resourceStore
  },
  get runtimeModuleLoader() {
    return getInitializedApplicationRuntimeContext().runtimeModuleLoader
  },
  get hotUpdates() {
    return getInitializedApplicationRuntimeContext().hotUpdates
  }
}

function getInitializedApplicationRuntimeContext(): ApplicationRuntimeContext {
  const registry = getOrCreateGlobalSharedObjectRegistry()
  const existing = registry.get(applicationRuntimeContextKey)
  if (existing) return existing
  const resourceStore = ResourceStore.fromSnapshot(runtimeApi.readRuntimeBridge())
  const runtimeModuleLoader = runtimeApi.readRuntimeLoader()
  const context = {
    resourceStore,
    runtimeModuleLoader,
    hotUpdates: connectRuntimeResourceStore(resourceStore, runtimeModuleLoader),
  }
  registry.set(applicationRuntimeContextKey, context)
  return context
}

/** 更新了 Store 的实现时重新构造实例，资源数据始终来自当前 Store。 */
export function refreshApplicationRuntimeContext(): void {
  const context = getInitializedApplicationRuntimeContext()
  context.hotUpdates.dispose()
  if (Object.getPrototypeOf(context.resourceStore) !== ResourceStore.prototype) {
    context.resourceStore = ResourceStore.fromSnapshot(context.resourceStore.exportItems())
  }
  context.hotUpdates = connectRuntimeResourceStore(context.resourceStore, context.runtimeModuleLoader)
}
