import type { ApplicationHost, IApplicationShell } from '../application/contracts.ts'
import {
  assertPluginManifest,
  planPluginActivation,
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

export type PluginState = 'registered' | 'loading' | 'activating' | 'active' | 'stopped' | 'failed'
export type PluginHostState = 'created' | 'starting' | 'active' | 'stopping' | 'failed' | 'stopped'

interface Registration {
  manifest: PluginManifest
  load: () => PluginModule | Promise<PluginModule>
  state: PluginState
  controller?: AbortController
  shell?: IApplicationShell
  cleanups: Array<() => void | Promise<void>>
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

  register(manifest: PluginManifest, load: Registration['load']): void {
    if (this.#state !== 'created') throw new Error('Cannot register plugins in host state: ' + this.#state)
    assertPluginManifest(manifest)
    if (manifest.id === '@lite-wiki/core') throw new Error('@lite-wiki/core cannot be a Plugin.')
    if (this.#plugins.has(manifest.id)) throw new Error('Plugin ID already registered: ' + manifest.id)
    if (typeof load !== 'function') throw new Error('Plugin entry requires a loader: ' + manifest.id)
    this.#plugins.set(manifest.id, { manifest: structuredClone(manifest), load, state: 'registered', cleanups: [] })
  }

  requireShell(): { pluginId: string; shell: IApplicationShell } {
    const shells = this.#order.flatMap((item) =>
      item.shell ? [{ pluginId: item.manifest.id, shell: item.shell }] : []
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
    this.#start = Promise.resolve().then(() => this.#loadAndActivate())
    return this.#start
  }

  stop(): Promise<void> {
    if (this.#stop) return this.#stop
    this.#stopping = true
    const starting = this.#state === 'starting'
    if (!starting) this.#state = 'stopping'
    this.#stop = (async () => {
      await this.#start?.catch(() => {})
      this.#state = 'stopping'
      try {
        await this.#deactivate()
      } finally {
        this.#state = 'stopped'
      }
    })()
    if (starting) {
      for (const item of this.#order)
        if (item.state === 'loading' || item.state === 'activating') item.controller?.abort()
    }
    return this.#stop
  }

  async #loadAndActivate(): Promise<void> {
    try {
      const manifests = [...this.#plugins.values()].map((item) => item.manifest)
      this.#order = planPluginActivation(manifests).map(({ id }) => this.#plugins.get(id)!)
      for (const item of this.#order) {
        if (this.#stopping) throw new DOMException('Plugin startup cancelled.', 'AbortError')
        const controller = this.#options.createAbortController?.() ?? new AbortController()
        item.controller = controller
        item.state = 'loading'
        // 等入口求值结束再清理提供方；即使此时取消，也不能让求值使用已停止的依赖。
        const module = await item.load()
        controller.signal.throwIfAborted()
        assertPluginModule(module, item.manifest.id)
        item.state = 'activating'
        const options = this.#options
        const context: PluginContext = {
          pluginId: item.manifest.id,
          signal: controller.signal,
          get application() {
            if (!options.application) throw new Error('Core Application Host is not attached.')
            return options.application
          },
          onDispose(cleanup) {
            controller.signal.throwIfAborted()
            if (typeof cleanup !== 'function') throw new Error('Invalid plugin cleanup: ' + item.manifest.id)
            item.cleanups.push(cleanup)
          }
        }
        const result = await abortable(Promise.resolve(module.activate?.(context)), controller.signal)
        controller.signal.throwIfAborted()
        if (result !== undefined) {
          if (!result || typeof result !== 'object' || Array.isArray(result))
            throw new Error('Invalid plugin activation: ' + item.manifest.id)
          for (const field of Object.keys(result))
            if (field !== 'shell') throw new Error('Core does not register plugin-defined APIs: ' + field)
          if (result.shell !== undefined && typeof result.shell?.mount !== 'function')
            throw new Error('Invalid Application Shell: ' + item.manifest.id)
          item.shell = result.shell
        }
        item.state = 'active'
      }
      if (this.#options.requireShell) this.requireShell()
      this.#state = 'active'
    } catch (error) {
      const item = this.#order.find((item) => item.state === 'loading' || item.state === 'activating')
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
      item.shell = undefined
      for (const cleanup of item.cleanups.splice(0).reverse()) {
        try {
          await cleanup()
        } catch (error) {
          errors.push(error)
        }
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

function assertPluginModule(module: PluginModule, id: string): void {
  if (!module || typeof module !== 'object' || Array.isArray(module))
    throw new Error('Plugin entry must default-export a module: ' + id)
  for (const field of Object.keys(module))
    if (field !== 'activate') throw new Error('Unsupported plugin specification field: ' + field)
  if (module.activate !== undefined && typeof module.activate !== 'function')
    throw new Error('Invalid plugin activate: ' + id)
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
