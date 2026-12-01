import {
  createRecordCatalogFrom,
  defineSharedKey,
  getSharedSingletons,
  runtimeApi,
  type RuntimeModuleLoader,
  systemMainPath
} from '@lite-wiki/runtime'
import { ResourceStore, type StoreReader } from '../resources.ts'

/** 浏览器启动时使用的应用运行时上下文。 */
export interface ApplicationRuntimeContext {
  resourceStore: ResourceStore
  runtimeModuleLoader: RuntimeModuleLoader
  hotUpdates: RuntimeResourceConnection
}

/** 连接构造即订阅 Store 变更并驱动模块热更新；dispose 后停止响应。 */
class RuntimeResourceConnection {
  readonly #controller = new AbortController()
  readonly #store: StoreReader
  readonly #loader: RuntimeModuleLoader
  #scheduled = false
  #pending: Promise<unknown> = Promise.resolve()
  #pluginManifest: string

  constructor(store: StoreReader, loader: RuntimeModuleLoader) {
    this.#store = store
    this.#loader = loader
    this.#pluginManifest = this.#readPluginManifest()
    store.subscribe(() => this.#scheduleUpdate(), { signal: this.#controller.signal })
  }

  /** 等待本轮资源变更及对应模块更新完成；失败会向调用方抛出。 */
  async whenIdle(): Promise<void> {
    let current: Promise<unknown>
    do {
      current = this.#pending
      await current
    } while (current !== this.#pending)
  }

  dispose(): void {
    this.#controller.abort()
  }

  #scheduleUpdate() {
    if (this.#scheduled || this.#controller.signal.aborted) return
    this.#scheduled = true
    // #pending 必须同步换新：whenIdle 靠同步比较本轮与下一轮的引用判断是否还有更新在排队。
    this.#pending = this.#applyScheduledUpdate()
    // 自动更新的错误通过 Loader 的 error 事件报告；whenIdle 仍保留拒绝结果。
    void this.#pending.catch(() => {
    })
  }

  async #applyScheduledUpdate(): Promise<void> {
    try {
      await this.#pending
    } catch {
      // 前一轮自动更新失败不阻断本轮队列。
    }
    this.#scheduled = false
    if (this.#controller.signal.aborted) return
    const nextManifest = this.#readPluginManifest()
    const invalidate = nextManifest !== this.#pluginManifest ? [systemMainPath] : []
    this.#pluginManifest = nextManifest
    // Core 收集生效资源和公开模块别名，Runtime 不解释 Store 或 Bundle。
    await this.#loader.update(createRecordCatalogFrom(this.#store.listResources(), this.#store.listBundles()), {
      invalidate
    })
  }

  #readPluginManifest(): string {
    return JSON.stringify(
      this.#store
        .listBundles()
        .filter((bundle) => bundle.bundleType === 'plugin')
        .map((bundle) => ({ ...bundle, entries: bundle.entries.map((entry) => entry.id) }))
    )
  }
}

const applicationRuntimeContextKey = defineSharedKey<ApplicationRuntimeContext>('lite-wiki.application-runtime-context')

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
  const sharedSingletons = getSharedSingletons()
  const existing = sharedSingletons.get(applicationRuntimeContextKey)
  if (existing) return existing
  const resourceStore = ResourceStore.fromSnapshot(runtimeApi.readStoreItems())
  const runtimeModuleLoader = runtimeApi.readRuntimeLoader()
  const context = {
    resourceStore,
    runtimeModuleLoader,
    hotUpdates: new RuntimeResourceConnection(resourceStore, runtimeModuleLoader)
  }
  sharedSingletons.set(applicationRuntimeContextKey, context)
  return context
}

/** 更新了 Store 的实现时重新构造实例，资源数据始终来自当前 Store。 */
export function refreshApplicationRuntimeContext(): void {
  const context = getInitializedApplicationRuntimeContext()
  context.hotUpdates.dispose()
  if (Object.getPrototypeOf(context.resourceStore) !== ResourceStore.prototype)
    context.resourceStore = ResourceStore.fromSnapshot(context.resourceStore.exportItems())
  context.hotUpdates = new RuntimeResourceConnection(context.resourceStore, context.runtimeModuleLoader)
}
