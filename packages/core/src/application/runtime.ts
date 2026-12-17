import {
  createRecordCatalogFrom,
  defineSharedKey,
  getRuntimeApi,
  getSharedSingletons,
  type RuntimeModuleLoader,
  systemMainPath
} from '@lite-wiki/runtime'
import { ResourceStore, type StoreReader } from '../kernel/resources.ts'
import { listStoreBundlesRaw, listStoreResourcesRaw } from '../kernel/store-internal.ts'

/** 浏览器启动时使用的应用运行时上下文。 */
interface ApplicationRuntimeContext {
  resourceStore: ResourceStore
  runtimeModuleLoader: RuntimeModuleLoader
  hotUpdates?: RuntimeResourceConnection
}

/** 连接构造即订阅 Store 变更并驱动模块热更新；信号中止后停止响应。 */
class RuntimeResourceConnection {
  readonly #signal: AbortSignal
  readonly #store: StoreReader
  readonly #loader: RuntimeModuleLoader
  #scheduled = false
  #pending: Promise<unknown> = Promise.resolve()
  #pluginBundleMetadata: string

  constructor(store: StoreReader, loader: RuntimeModuleLoader, signal: AbortSignal) {
    this.#signal = signal
    this.#store = store
    this.#loader = loader
    this.#pluginBundleMetadata = this.#readPluginBundleMetadata()
    store.subscribe(() => this.#scheduleUpdate(), { signal })
  }

  /** 等待本轮资源变更及对应模块更新完成；失败会向调用方抛出。 */
  async whenIdle(): Promise<void> {
    let current: Promise<unknown>
    do {
      current = this.#pending
      await current
    } while (current !== this.#pending)
  }

  #scheduleUpdate() {
    if (this.#scheduled || this.#signal.aborted) return
    this.#scheduled = true
    // #pending 必须同步换新：whenIdle 靠同步比较本轮与下一轮的引用判断是否还有更新在排队。
    this.#pending = this.#applyScheduledUpdate()
    // 自动更新的错误通过 Loader 的 error 事件报告；whenIdle 仍保留拒绝结果。
    void this.#pending.catch(() => {})
  }

  async #applyScheduledUpdate(): Promise<void> {
    try {
      await this.#pending
    } catch {
      // 前一轮自动更新失败不阻断本轮队列。
    }
    this.#scheduled = false
    if (this.#signal.aborted) return
    const nextMetadata = this.#readPluginBundleMetadata()
    const invalidate = nextMetadata !== this.#pluginBundleMetadata ? [systemMainPath] : []
    this.#pluginBundleMetadata = nextMetadata
    // Core 收集生效资源和公开模块别名，Runtime 不解释 Store 或 Bundle。
    await this.#loader.update(
      createRecordCatalogFrom(listStoreResourcesRaw(this.#store), listStoreBundlesRaw(this.#store)),
      {
        invalidate
      }
    )
  }

  #readPluginBundleMetadata(): string {
    return JSON.stringify(
      listStoreBundlesRaw(this.#store)
        .filter((bundle) => bundle.bundleType === 'plugin')
        .map((bundle) => ({ ...bundle, entries: bundle.entries.map((entry) => entry.id) }))
    )
  }
}

const applicationRuntimeContextKey = defineSharedKey<ApplicationRuntimeContext>('lite-wiki.application-runtime-context')

/** 应用级 Resource Store 与模块加载器；所有调用方共享同一个实例。 */
export const applicationRuntimeContext = {
  get resourceStore() {
    return getInitializedApplicationRuntimeContext().resourceStore
  },
  get runtimeModuleLoader() {
    return getInitializedApplicationRuntimeContext().runtimeModuleLoader
  },
  get hotUpdates() {
    const updates = getInitializedApplicationRuntimeContext().hotUpdates
    if (!updates) throw new Error('Application hot updates have not been connected.')
    return updates
  }
}

function getInitializedApplicationRuntimeContext(): ApplicationRuntimeContext {
  const sharedSingletons = getSharedSingletons()
  const existing = sharedSingletons.get(applicationRuntimeContextKey)
  if (existing) return existing
  const runtime = getRuntimeApi()
  const resourceStore = ResourceStore.fromSnapshot(runtime.readStoreItems())
  const runtimeModuleLoader = runtime.readRuntimeLoader()
  const context = { resourceStore, runtimeModuleLoader }
  sharedSingletons.set(applicationRuntimeContextKey, context)
  return context
}

/** 刷新 Store 实现，供应用在连接本轮热更新前读取和调整启动快照。 */
export function prepareApplicationRuntimeContext() {
  const context = getInitializedApplicationRuntimeContext()
  if (Object.getPrototypeOf(context.resourceStore) !== ResourceStore.prototype)
    context.resourceStore = ResourceStore.fromSnapshot(context.resourceStore.exportItems())
  return context
}

/** 调用方先中止上一轮信号，再用当前 Store 状态作为本轮热更新的基线。 */
export function refreshApplicationRuntimeContext(signal: AbortSignal): void {
  signal.throwIfAborted()
  const context = prepareApplicationRuntimeContext()
  context.hotUpdates = new RuntimeResourceConnection(context.resourceStore, context.runtimeModuleLoader, signal)
}
