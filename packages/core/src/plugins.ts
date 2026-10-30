import type { StoreItem } from './resources.ts'
import type { ApplicationHost, IApplicationShell } from './application.ts'

/** 从 package.json 生成并随 Bundle 保存的插件资源声明。 */
export interface PluginManifest {
  id: string
  version: string
  entry: string
  assets: readonly PluginAsset[]
  workers: readonly PluginWorker[]
  html?: string
}

export interface PluginAsset {
  kind: 'classic-script' | 'stylesheet'
  path: string
}

export interface PluginWorker {
  name: string
  entry: string
  bootstrap?: readonly string[]
  modules?: readonly string[]
}

export interface PluginHtmlRenderContext {
  items: readonly StoreItem[]
  document: Document
}

export interface PluginHtmlContribution {
  tagName: string
  render(context: PluginHtmlRenderContext, element: HTMLElement): void
}

/** HTML 生成和运行时激活是独立协议。 */
export interface PluginHtmlDefinition {
  id: string
  html: readonly PluginHtmlContribution[]
}

const pluginIdMaxLength = 214
const npmPackagePartPattern = '[a-z0-9._-]+'
const scopedPluginIdPattern = '@' + npmPackagePartPattern + '/(?!\\.)' + npmPackagePartPattern
const unscopedPluginIdPattern = '(?![._-])(?!node_modules$|favicon\\.ico$)' + npmPackagePartPattern
const pluginIdPattern = new RegExp('^(?:' + scopedPluginIdPattern + '|' + unscopedPluginIdPattern + ')$')

export function isPluginId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= pluginIdMaxLength && pluginIdPattern.test(value)
}

export function assertPluginId(value: unknown): asserts value is string {
  if (typeof value !== 'string') throw new Error('Plugin ID must be a string: ' + String(value))
  if (value.length > pluginIdMaxLength) throw new Error('Plugin ID cannot exceed 214 characters: ' + value)
  if (!pluginIdPattern.test(value))
    throw new Error('Invalid plugin ID format: ' + value + '. Expected name or @scope/name.')
}

export function assertPluginManifest(value: unknown): asserts value is PluginManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Plugin Manifest must be an object.')
  const manifest = value as PluginManifest
  assertPluginId(manifest.id)
  if (typeof manifest.version !== 'string' || !manifest.version.trim()) {
    throw new Error('Plugin Manifest version cannot be empty: ' + manifest.id)
  }
  const prefix = '$:/plugins/' + manifest.id + '/'
  const assertPath = (path: unknown) => {
    if (typeof path !== 'string' || !path.startsWith(prefix) || path.includes('/../') || path.includes('/./')) {
      throw new Error('Plugin Manifest resource is outside its namespace: ' + String(path))
    }
  }
  assertPath(manifest.entry)
  if (!/^index\.(?:js|ts|tsx)$/.test(manifest.entry.slice(prefix.length))) {
    throw new Error('Plugin Manifest entry must be index.js, index.ts or index.tsx: ' + manifest.id)
  }
  if (!Array.isArray(manifest.assets) || !Array.isArray(manifest.workers)) {
    throw new Error('Plugin Manifest assets and workers must be arrays: ' + manifest.id)
  }
  for (const asset of manifest.assets) {
    if (!asset || !['classic-script', 'stylesheet'].includes(asset.kind))
      throw new Error('Invalid plugin asset: ' + manifest.id)
    assertPath(asset.path)
  }
  const names = new Set<string>()
  for (const worker of manifest.workers) {
    if (!worker || typeof worker.name !== 'string' || !worker.name || names.has(worker.name)) {
      throw new Error('Invalid or duplicate plugin Worker name: ' + manifest.id)
    }
    names.add(worker.name)
    assertPath(worker.entry)
    if (worker.bootstrap !== undefined && !Array.isArray(worker.bootstrap)) throw new Error('Invalid Worker bootstrap.')
    for (const path of [...(worker.bootstrap ?? []), ...(worker.modules ?? [])]) assertPath(path)
  }
  if (manifest.html !== undefined) assertPath(manifest.html)
}

export function assertPluginHtmlContributions(plugin: PluginHtmlDefinition): void {
  assertPluginId(plugin.id)
  if (!Array.isArray(plugin.html)) throw new Error('Plugin ' + plugin.id + ' HTML contributions must be an array.')
  for (const contribution of plugin.html) {
    if (
      !contribution ||
      typeof contribution.tagName !== 'string' ||
      !/^[a-z][a-z0-9-]*$/.test(contribution.tagName) ||
      ['html', 'head', 'body'].includes(contribution.tagName)
    )
      throw new Error('Plugin ' + plugin.id + ' HTML contribution has an invalid tag name.')
    if (typeof contribution.render !== 'function') {
      throw new Error('Plugin ' + plugin.id + ' HTML contribution must provide a render function.')
    }
  }
}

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

/** Core 只接收自己的扩展和一个插件停止入口，不登记插件内部对象。 */
export interface PluginActivation {
  shell?: IApplicationShell

  dispose?(): void | Promise<void>
}

export interface PluginContext {
  readonly pluginId: string
  readonly signal: AbortSignal
  readonly application: ApplicationHost
}

export interface PluginModule {
  activate?(context: PluginContext): void | PluginActivation | Promise<void | PluginActivation>
}

export function definePlugin(module: PluginModule): PluginModule {
  return Object.freeze({ ...module })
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
      list: () => [...diagnostics],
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
      item.activation?.shell ? [{ pluginId: item.manifest.id, shell: item.activation.shell }] : [],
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
          },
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
      details: error,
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
      },
    )
  })
}
