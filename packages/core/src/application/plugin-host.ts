import { PluginLifecycle } from '../kernel/plugin-lifecycle.ts'
import { assertPluginManifest, type PluginManifest } from '../kernel/plugin-manifest.ts'
import { type ApplicationHost, assertPluginLifecycle } from './contracts.ts'

/** 把浏览器的激活入口接到单轮 Kernel 生命周期。 */
export class ApplicationPluginHost {
  readonly lifecycle = new PluginLifecycle()
  readonly #application: ApplicationHost

  constructor(application: ApplicationHost) {
    this.#application = application
  }

  register(manifest: PluginManifest, loadActivation?: () => unknown) {
    assertPluginManifest(manifest)
    const { id, activate } = manifest
    if (activate !== undefined && !loadActivation) throw new Error('Plugin activation entry requires a loader: ' + id)
    if (activate === undefined && loadActivation)
      throw new Error('Plugin without an activation entry cannot have a loader: ' + id)
    this.lifecycle.register(
      manifest,
      loadActivation &&
        (async (scope) => {
          const { pluginId, signal } = scope
          // 入口求值不能中断；取消时仍等求值结束，且不再进入 activate。
          const activation = await loadActivation()
          signal.throwIfAborted()
          assertPluginLifecycle(activation, pluginId)
          const result = await abortable(
            Promise.resolve(activation.activate({ ...scope, application: this.#application })),
            signal
          )
          signal.throwIfAborted()
          if (result !== undefined) throw new Error('Plugin activate must not return a value: ' + pluginId)
        })
    )
  }
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal) {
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
