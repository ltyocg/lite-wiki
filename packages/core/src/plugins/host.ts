import type { ApplicationHost, IApplicationShell } from '../application/contracts.ts'
import {
  assertPluginManifest,
  type PluginActivation,
  type PluginContext,
  type PluginManifest,
  type PluginModule
} from './manifest.ts'

export type DiagnosticSeverity = 'info' | 'warning' | 'error'

export interface Diagnostic {
  code: string
  message: string
  severity: DiagnosticSeverity
  source?: string
  details?: unknown
}

export interface DiagnosticSink {
  report(diagnostic: Diagnostic): void

  list(): readonly Diagnostic[]
}

export type PluginState = 'registered' | 'activating' | 'active' | 'stopped' | 'failed'
export type PluginHostState = 'created' | 'starting' | 'active' | 'stopping' | 'failed' | 'stopped'

interface Registration {
  manifest: PluginManifest
  module: PluginModule
  state: PluginState
  controller?: AbortController
  activation?: PluginActivation
}

export interface PluginHostAccess {
  listPlugins(): readonly PluginManifest[]
}

export interface PluginHostOptions {
  application?: ApplicationHost
  requireShell?: boolean
  createAbortController?: () => AbortController
}

export class PluginHost {
  readonly diagnostics: DiagnosticSink
  readonly access: PluginHostAccess
  #plugins = new Map<string, Registration>()
  #state: PluginHostState = 'created'
  #order: Registration[] = []
  #start?: Promise<void>
  #stop?: Promise<void>
  #stopping = false
  #options: PluginHostOptions

  constructor(options: PluginHostOptions = {}) {
    this.#options = options
    const diagnostics: Diagnostic[] = []
    this.diagnostics = {
      report: (diagnostic) => {
        diagnostics.push(diagnostic)
      },
      list: () => [...diagnostics]
    }
    this.access = { listPlugins: () => this.listPlugins() }
  }

  get state(): PluginHostState {
    return this.#state
  }

  listPlugins(): readonly PluginManifest[] {
    return [...this.#plugins.values()].map((item) => structuredClone(item.manifest))
  }

  listStates(): readonly { id: string; state: PluginState }[] {
    return [...this.#plugins.values()].map((item) => ({ id: item.manifest.id, state: item.state }))
  }

  register(manifest: PluginManifest, module: PluginModule): void {
    if (this.#state !== 'created') throw new Error('Cannot register plugins in host state: ' + this.#state)
    assertPluginManifest(manifest)
    if (manifest.id === '@lite-wiki/core') throw new Error('@lite-wiki/core cannot be a Plugin.')
    if (this.#plugins.has(manifest.id)) throw new Error('Plugin ID already registered: ' + manifest.id)
    if (!module || typeof module !== 'object' || Array.isArray(module))
      throw new Error('Plugin entry must export a module: ' + manifest.id)
    for (const field of Object.keys(module)) {
      if (field !== 'activate') throw new Error('Unsupported plugin specification field: ' + field)
    }
    if (module.activate !== undefined && typeof module.activate !== 'function')
      throw new Error('Invalid plugin activate: ' + manifest.id)
    this.#plugins.set(manifest.id, { manifest: structuredClone(manifest), module, state: 'registered' })
  }

  requireShell(): { pluginId: string; shell: IApplicationShell } {
    const shells = this.#order.flatMap((item) =>
      item.activation?.shell ? [{ pluginId: item.manifest.id, shell: item.activation.shell }] : []
    )
    if (shells.length !== 1) throw new Error('Application must provide exactly one Shell, found: ' + shells.length)
    return shells[0]
  }

  start(): Promise<void> {
    if (this.#state === 'stopped' || this.#state === 'stopping' || this.#state === 'failed') {
      return Promise.reject(new Error('Cannot start host in state: ' + this.#state))
    }
    if (this.#start) return this.#start
    this.#state = 'starting'
    this.#start = Promise.resolve().then(() => this.#activate())
    return this.#start
  }

  stop(): Promise<void> {
    if (this.#stop) return this.#stop
    this.#stopping = true
    if (this.#state === 'starting') {
      for (const item of this.#order) if (item.state === 'activating') item.controller?.abort()
    } else this.#state = 'stopping'
    this.#stop = (async () => {
      await this.#start?.catch(() => {
      })
      this.#state = 'stopping'
      try {
        await this.#deactivate()
      } finally {
        this.#state = 'stopped'
      }
    })()
    return this.#stop
  }

  async #activate(): Promise<void> {
    this.#order = [...this.#plugins.values()].toSorted((a, b) => (a.manifest.id < b.manifest.id ? -1 : 1))
    try {
      for (const item of this.#order) {
        if (this.#stopping) throw new DOMException('Plugin startup cancelled.', 'AbortError')
        const controller = this.#options.createAbortController?.() ?? new AbortController()
        item.controller = controller
        item.state = 'activating'
        const options = this.#options
        const context: PluginContext = {
          pluginId: item.manifest.id,
          signal: controller.signal,
          get application() {
            if (!options.application) throw new Error('Core Application Host is not attached.')
            return options.application
          }
        }
        let observed = false
        const pending = Promise.resolve(item.module.activate?.(context))
        void pending
          .then((result) => {
            if (controller.signal.aborted && !observed && typeof result?.dispose === 'function') {
              Promise.resolve()
                .then(() => result.dispose?.())
                .catch((error) => this.#diagnose(item, 'plugin-late-stop-failed', error))
            }
          })
          .catch(() => {
          })
        const result = await abortable(pending, controller.signal)
        if (result !== undefined) {
          if (!result || typeof result !== 'object' || Array.isArray(result))
            throw new Error('Invalid plugin activation: ' + item.manifest.id)
          // 即使 Core 扩展校验失败，插件已经返回的有效停止入口仍须执行。
          if (typeof result.dispose === 'function') item.activation = { dispose: () => result.dispose?.() }
          observed = true
          controller.signal.throwIfAborted()
          for (const field of Object.keys(result))
            if (field !== 'shell' && field !== 'dispose') {
              throw new Error('Core does not register plugin-defined APIs: ' + field)
            }
          if (result.shell && typeof result.shell.mount !== 'function')
            throw new Error('Invalid Application Shell: ' + item.manifest.id)
          if (result.dispose !== undefined && typeof result.dispose !== 'function')
            throw new Error('Invalid plugin dispose: ' + item.manifest.id)
          item.activation = result
        }
        observed = true
        item.state = 'active'
      }
      if (this.#options.requireShell) this.requireShell()
      this.#state = 'active'
    } catch (error) {
      const item = this.#order.find((item) => item.state === 'activating')
      if (item) item.state = 'failed'
      this.#diagnose(item, 'plugin-startup-failed', error)
      let cleanupError: unknown
      try {
        await this.#deactivate()
      } catch (failure) {
        cleanupError = failure
      }
      this.#state = this.#stopping ? 'stopped' : 'failed'
      if (cleanupError) throw new AggregateError([error, cleanupError], String(error), { cause: error })
      throw error
    }
  }

  async #deactivate(): Promise<void> {
    const errors: unknown[] = []
    for (const item of this.#order.slice().reverse()) {
      item.controller?.abort()
      item.controller = undefined
      const activation = item.activation
      item.activation = undefined
      try {
        await activation?.dispose?.()
      } catch (error) {
        errors.push(error)
      }
      if (item.state !== 'failed') item.state = 'stopped'
    }
    if (errors.length) {
      const error = new AggregateError(errors, 'Plugin stop failed.')
      this.#diagnose(undefined, 'plugin-stop-failed', error)
      throw error
    }
  }

  #diagnose(item: Registration | undefined, code: string, error: unknown): void {
    this.diagnostics.report({
      code,
      message: String(error),
      severity: 'error',
      source: item?.manifest.id ?? '@lite-wiki/core',
      details: error
    })
  }
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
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
