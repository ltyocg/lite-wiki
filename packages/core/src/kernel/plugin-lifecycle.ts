import { assertPluginIdentity, planPluginActivation, type PluginIdentity } from './plugin-manifest.ts'

export interface Diagnostic {
  code: string
  message: string
  severity: 'info' | 'warning' | 'error'
  source?: string
  details?: unknown
}

export interface PluginStartupContext {
  readonly pluginId: string
  readonly signal: AbortSignal
  onDispose(cleanup: () => void | Promise<void>): void
}

type Startup = (context: PluginStartupContext) => void | Promise<void>
type PluginState = 'registered' | 'activating' | 'active' | 'stopped' | 'failed'
type LifecycleState = 'created' | 'starting' | 'active' | 'stopping' | 'failed' | 'stopped'

interface Registration {
  identity: PluginIdentity
  startup?: Startup
  state: PluginState
  controller?: AbortController
  cleanups: Array<() => void | Promise<void>>
}

/** 单轮生命周期。启动回调响应取消，并可在返回前等待不能中断的工作。 */
export class PluginLifecycle {
  readonly #diagnostics: Diagnostic[] = []
  readonly diagnostics = {
    report: (diagnostic: Diagnostic) => {
      this.#diagnostics.push(diagnostic)
    },
    list: (): readonly Diagnostic[] => [...this.#diagnostics]
  }

  #plugins = new Map<string, Registration>()
  #state: LifecycleState = 'created'
  #order: Registration[] = []
  #start?: Promise<void>
  #stop?: Promise<void>
  #pending?: Registration

  get state(): LifecycleState {
    return this.#state
  }

  listStates(): readonly { id: string; state: PluginState }[] {
    return [...this.#plugins.values()].map(({ identity, state }) => ({ id: identity.id, state }))
  }

  register(identity: PluginIdentity, startup?: Startup): void {
    if (this.#state !== 'created') throw new Error('Cannot register plugins in host state: ' + this.#state)
    assertPluginIdentity(identity)
    const { id, pluginDependencies, optionalPluginDependencies } = identity
    if (this.#plugins.has(id)) throw new Error('Plugin ID already registered: ' + id)
    this.#plugins.set(id, {
      identity: {
        id,
        pluginDependencies: [...pluginDependencies],
        optionalPluginDependencies: optionalPluginDependencies?.slice()
      },
      startup,
      state: 'registered',
      cleanups: []
    })
  }

  start(): Promise<void> {
    if (this.#stop || this.#state === 'failed' || this.#state === 'stopped') {
      return Promise.reject(new Error('Cannot start host in state: ' + this.#state))
    }
    if (this.#start) return this.#start
    this.#state = 'starting'
    this.#start = Promise.resolve().then(() => this.#activate())
    return this.#start
  }

  stop(): Promise<void> {
    if (this.#stop) return this.#stop
    this.#state = 'stopping'
    this.#stop = (async () => {
      await this.#start?.catch(() => {})
      try {
        await this.#deactivate()
      } finally {
        this.#state = 'stopped'
      }
    })()
    // 先取消进行中的回调，依赖仍可用，直到该回调退出后才逆序清理。
    this.#pending?.controller?.abort()
    return this.#stop
  }

  async #activate(): Promise<void> {
    try {
      this.#order = planPluginActivation([...this.#plugins.values()].map(({ identity }) => identity)).map(({ id }) =>
        this.#plugins.get(id)!
      )
      if (this.#stop) throw new DOMException('Plugin startup cancelled.', 'AbortError')
      for (const item of this.#order) {
        if (item.startup) {
          this.#pending = item
          const controller = (item.controller = new AbortController())
          const { signal } = controller
          const pluginId = item.identity.id
          item.state = 'activating'
          await item.startup({
            pluginId,
            signal,
            onDispose(cleanup) {
              signal.throwIfAborted()
              if (typeof cleanup !== 'function') throw new Error('Invalid plugin cleanup: ' + pluginId)
              item.cleanups.push(cleanup)
            }
          })
          signal.throwIfAborted()
          this.#pending = undefined
        }
        item.state = 'active'
      }
      this.#state = 'active'
    } catch (error) {
      const item = this.#pending
      this.#pending = undefined
      if (item) item.state = 'failed'
      this.#diagnose('plugin-startup-failed', error, item?.identity.id)
      try {
        await this.#deactivate()
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], String(error), { cause: error })
      } finally {
        this.#state = this.#stop ? 'stopped' : 'failed'
      }
      throw error
    }
  }

  async #deactivate(): Promise<void> {
    const errors: unknown[] = []
    for (const item of this.#order.toReversed()) {
      item.controller?.abort()
      item.controller = undefined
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
      this.#diagnose('plugin-stop-failed', error)
      throw error
    }
  }

  #diagnose(code: string, error: unknown, source = '@lite-wiki/core'): void {
    this.diagnostics.report({ code, message: String(error), severity: 'error', source, details: error })
  }
}
