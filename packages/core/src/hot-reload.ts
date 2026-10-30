import {
  createRecordCatalog,
  type RuntimeModuleLoader,
  type RuntimeResourceCatalog,
  systemMainPath,
} from '@lite-wiki/runtime'
import { type DependencyResourceBundle, type StoreReader } from './resources.ts'

export interface RuntimeResourceConnection {
  /** 等待本轮资源变更及对应模块更新完成；失败会向调用方抛出。 */
  whenIdle(): Promise<void>

  dispose(): void
}

/** 只在 Core 中收集生效资源和 dependency 别名，Runtime 不解释 Store 或 Bundle。 */
export function createStoreRuntimeCatalog(store: StoreReader): RuntimeResourceCatalog {
  const moduleAliases: Record<string, string> = {}
  for (const bundle of store.listBundles()) {
    if (bundle.bundleType !== 'dependency') continue
    for (const [alias, id] of Object.entries((bundle as DependencyResourceBundle).moduleAliases)) {
      if (Object.hasOwn(moduleAliases, alias) && moduleAliases[alias] !== id) {
        throw new Error(`Dependency module alias conflict: ${alias}`)
      }
      moduleAliases[alias] = id
    }
  }
  return createRecordCatalog(
    store.listResources().map(({ id, content }) => ({ id, content })),
    { moduleAliases },
  )
}

export function connectRuntimeResourceStore(
  store: StoreReader,
  loader: RuntimeModuleLoader,
): RuntimeResourceConnection {
  const controller = new AbortController()
  let scheduled = false
  let pending: Promise<unknown> = Promise.resolve()
  const readPluginManifest = () =>
    JSON.stringify(
      store
        .listBundles()
        .filter((bundle) => bundle.bundleType === 'plugin')
        .map((bundle) => ({ ...bundle, entries: bundle.entries.map((entry) => entry.id) })),
    )
  let pluginManifest = readPluginManifest()
  store.subscribe(
    {},
    () => {
      if (scheduled || controller.signal.aborted) return
      scheduled = true
      pending = pending
        .catch(() => {
        })
        .then(async () => {
          scheduled = false
          if (!controller.signal.aborted) {
            const nextManifest = readPluginManifest()
            const invalidate = nextManifest !== pluginManifest ? [systemMainPath] : []
            pluginManifest = nextManifest
            await loader.update(createStoreRuntimeCatalog(store), { invalidate })
          }
        })
      // 自动更新的错误通过 Loader 的 error 事件报告；whenIdle 仍保留拒绝结果。
      void pending.catch(() => {
      })
    },
    { signal: controller.signal },
  )
  return {
    async whenIdle() {
      let current: Promise<unknown>
      do {
        current = pending
        await current
      } while (current !== pending)
    },
    dispose() {
      controller.abort()
    },
  }
}
