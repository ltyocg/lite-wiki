export type RuntimeModuleExports = Record<string, unknown>
export type ModuleReloadMode = 'auto' | 'host'

/** 模块自行接收更新，或显式接收直接依赖的更新。 */
export class RuntimeHotContext {
  readonly data: Record<string, unknown>
  readonly signal: AbortSignal
  readonly #state: ModuleHotState
  readonly #resolve: (specifier: string) => string

  constructor(state: ModuleHotState, resolve: (specifier: string) => string) {
    this.#state = state
    this.#resolve = resolve
    this.data = state.data
    this.signal = state.controller.signal
  }

  accept(callback?: (module: RuntimeModuleExports | undefined) => void | Promise<void>): void
  accept(dependency: string, callback: (module: RuntimeModuleExports | undefined) => void | Promise<void>): void
  accept(dependency?: unknown, callback?: unknown): void {
    const state = this.#state
    if (state.controller.signal.aborted) throw new Error('Cannot accept updates from a stopped module.')
    if (dependency === undefined || typeof dependency === 'function') {
      state.selfAccepted = true
      state.selfCallback = dependency as ModuleHotState['selfCallback']
      return
    }
    if (typeof dependency !== 'string') throw new Error('Hot dependency must be a module specifier.')
    if (typeof callback !== 'function') throw new Error('Dependency hot acceptance requires a callback.')
    state.dependencies.push({
      id: this.#resolve(dependency),
      specifier: dependency,
      callback: (module) => callback(module)
    })
  }

  onDispose(callback: (data: Record<string, unknown>) => void | Promise<void>): void {
    if (this.#state.controller.signal.aborted) throw new Error('Cannot register cleanup on a stopped module.')
    this.#state.cleanups.push(callback)
  }
}

declare global {
  interface ImportMeta {
    readonly hot?: RuntimeHotContext
  }
}

export type RuntimeModuleUpdate = {
  changed: readonly string[]
  invalidated: readonly string[]
  /** 更新传播到了由宿主管理或未声明 accept 的外部 import 入口。 */
  unaccepted: readonly string[]
}

export type RuntimeModuleUpdateEvent = RuntimeModuleUpdate &
  ({ phase: 'before' | 'reload' | 'after' } | { phase: 'error'; error: unknown })

export interface ModuleHotState {
  controller: AbortController
  data: Record<string, unknown>
  cleanups: Array<(data: Record<string, unknown>) => void | Promise<void>>
  selfAccepted: boolean
  selfCallback?: (module: RuntimeModuleExports | undefined) => void | Promise<void>
  dependencies: Array<{
    id: string
    specifier: string
    callback: (module: RuntimeModuleExports | undefined) => void | Promise<void>
  }>
}

/** 所有导入路径都必须到达 accept 边界；循环依赖通过 visited 去重。 */
export function planModuleUpdate(
  changed: readonly string[],
  dependencies: ReadonlyMap<string, ReadonlySet<string>>,
  states: ReadonlyMap<string, ModuleHotState>,
  roots: ReadonlyMap<string, ModuleReloadMode>
): RuntimeModuleUpdate {
  const importers = new Map<string, Set<string>>()
  for (const [origin, targets] of dependencies) {
    for (const target of targets) {
      let parents = importers.get(target)
      if (!parents) importers.set(target, (parents = new Set()))
      parents.add(origin)
    }
  }
  const invalidated = new Set<string>()
  const unaccepted = new Set<string>()
  const visit = (id: string) => {
    if (invalidated.has(id)) return
    invalidated.add(id)
    if (roots.get(id) === 'host') unaccepted.add(id)
    else {
      if (states.get(id)?.selfAccepted) return
      if (roots.has(id)) unaccepted.add(id)
    }
    for (const origin of importers.get(id) ?? []) {
      const accepted = states.get(origin)?.dependencies.some((entry) => entry.id === id)
      if (!accepted) visit(origin)
    }
  }
  for (const id of changed) visit(id)
  return { changed: [...changed], invalidated: [...invalidated], unaccepted: [...unaccepted] }
}
