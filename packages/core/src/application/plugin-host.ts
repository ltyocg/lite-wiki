import { PluginLifecycle } from '../kernel/plugin-lifecycle.ts'
import { assertPluginManifest, type PluginManifest } from '../kernel/plugin-manifest.ts'
import type { StoreItem, StoreReader } from '../kernel/resources.ts'
import type { ApplicationHost, ApplicationPreparationHost, PluginActivation, SavedHtmlTransform } from './contracts.ts'

/** 只投影准备阶段的能力；类型收窄不能隐藏实际 Store 上的写入和导出方法。 */
export function createApplicationPreparationHost({
  document,
  localization,
  moduleLoader,
  resourceStore: store
}: ApplicationPreparationHost): ApplicationPreparationHost {
  const resourceStore: StoreReader = {
    get: store.get.bind(store),
    getResource: store.getResource.bind(store),
    getBundle: store.getBundle.bind(store),
    listResources: store.listResources.bind(store),
    listBundles: store.listBundles.bind(store),
    getResourceVersions: store.getResourceVersions.bind(store),
    subscribe: store.subscribe.bind(store)
  }
  return Object.freeze({ document, localization, moduleLoader, resourceStore: Object.freeze(resourceStore) })
}

/** 把浏览器的入口求值、准备结果和导出改写接到单轮 Kernel 生命周期。 */
export class ApplicationPluginHost {
  readonly lifecycle = new PluginLifecycle()
  readonly #application: ApplicationHost
  readonly #transforms = new Map<string, { signal: AbortSignal; transforms: SavedHtmlTransform[] }>()

  constructor(application: ApplicationHost) {
    this.#application = application
  }

  register(manifest: PluginManifest, loadActivation?: () => unknown, prepareResult?: unknown): void {
    assertPluginManifest(manifest)
    const { id, activate } = manifest
    if (activate !== undefined && !loadActivation) throw new Error('Plugin activation entry requires a loader: ' + id)
    if (activate === undefined && loadActivation)
      throw new Error('Plugin without an activation entry cannot have a loader: ' + id)
    this.lifecycle.register(
      manifest,
      loadActivation &&
        (async ({ pluginId, signal, onDispose }) => {
          // 入口求值不能中断；取消时仍等求值结束，且不再进入 activate。
          const activation = await loadActivation()
          signal.throwIfAborted()
          assertPluginActivation(activation, pluginId)
          const transforms: SavedHtmlTransform[] = []
          onDispose(() => {
            this.#transforms.delete(pluginId)
          })
          const result = await abortable(
            Promise.resolve(
              activation.activate?.({
                pluginId,
                signal,
                onDispose,
                application: this.#application,
                prepareResult,
                registerSavedHtmlTransform(transform) {
                  signal.throwIfAborted()
                  if (typeof transform !== 'function')
                    throw new Error('Invalid plugin saved HTML transform: ' + pluginId)
                  transforms.push(transform)
                }
              })
            ),
            signal
          )
          signal.throwIfAborted()
          if (result !== undefined) throw new Error('Plugin activate must not return a value: ' + pluginId)
          this.#transforms.set(pluginId, { signal, transforms })
        })
    )
  }

  async transformSavedHtml(items: readonly StoreItem[]): Promise<readonly StoreItem[]> {
    let transformed = items
    for (const [id, { signal, transforms }] of this.#transforms) {
      signal.throwIfAborted()
      for (const transform of transforms) {
        const next = await transform(transformed)
        signal.throwIfAborted()
        if (!Array.isArray(next))
          throw new Error(`Plugin saved HTML transform must return an array of Store items: ${id}`)
        transformed = next
      }
    }
    return transformed
  }
}

function assertPluginActivation(value: unknown, id: string): asserts value is PluginActivation {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Plugin activation entry must default-export a descriptor: ' + id)
  for (const field of Object.keys(value))
    if (field !== 'activate') throw new Error('Unsupported plugin activation field: ' + field)
  const { activate } = value as Partial<PluginActivation>
  if (activate !== undefined && typeof activate !== 'function') throw new Error('Invalid plugin activate: ' + id)
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', abort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', abort)
        reject(error)
      }
    )
  })
}
