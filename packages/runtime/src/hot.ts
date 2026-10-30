export type RuntimeModuleExports = Record<string, unknown>

/** 模块自行接收更新，或显式接收直接依赖的更新。 */
export interface RuntimeHotContext {
  readonly data: Record<string, unknown>
  readonly signal: AbortSignal

  accept(callback?: (module: RuntimeModuleExports | undefined) => void | Promise<void>): void

  accept(dependency: string, callback: (module: RuntimeModuleExports | undefined) => void | Promise<void>): void

  accept(
    dependencies: readonly string[],
    callback: (modules: readonly (RuntimeModuleExports | undefined)[]) => void | Promise<void>,
  ): void

  dispose(callback: (data: Record<string, unknown>) => void | Promise<void>): void
}

declare global {
  interface ImportMeta {
    readonly hot?: RuntimeHotContext
  }
}

export type RuntimeModuleUpdate = {
  changed: readonly string[]
  invalidated: readonly string[]
  /** 更新传播到了未声明 accept 的外部 import 入口。 */
  unaccepted: readonly string[]
}

export type RuntimeModuleUpdateEvent = RuntimeModuleUpdate &
  ({ phase: 'before' | 'reload' | 'after' } | { phase: 'error'; error: unknown })

export type ModuleHotState = {
  controller: AbortController
  data: Record<string, unknown>
  disposers: Array<(data: Record<string, unknown>) => void | Promise<void>>
  selfAccepted: boolean
  autoAccepted: boolean
  manualAccepted: boolean
  autoSignature: string
  selfCallback?: (module: RuntimeModuleExports | undefined) => void | Promise<void>
  dependencies: Array<{
    ids: readonly string[]
    callback: (modules: readonly (RuntimeModuleExports | undefined)[]) => void | Promise<void>
  }>
}

export function createModuleHotState(data: Record<string, unknown>): ModuleHotState {
  return {
    controller: new AbortController(),
    data,
    disposers: [],
    selfAccepted: false,
    autoAccepted: false,
    manualAccepted: false,
    autoSignature: '',
    dependencies: [],
  }
}

export function createModuleHotContext(
  state: ModuleHotState,
  resolve: (specifier: string) => string,
): RuntimeHotContext {
  return {
    data: state.data,
    signal: state.controller.signal,
    accept(dependencies?: unknown, callback?: unknown) {
      if (state.controller.signal.aborted) throw new Error('Cannot accept updates from a disposed module.')
      if (dependencies === undefined || typeof dependencies === 'function') {
        state.selfAccepted = true
        state.manualAccepted = true
        state.selfCallback = dependencies as ModuleHotState['selfCallback']
        return
      }
      if (typeof callback !== 'function') throw new Error('Dependency hot acceptance requires a callback.')
      const single = typeof dependencies === 'string'
      const specifiers = single ? [dependencies] : dependencies
      if (!Array.isArray(specifiers) || !specifiers.every((specifier) => typeof specifier === 'string')) {
        throw new Error('Hot dependencies must be module specifiers.')
      }
      state.dependencies.push({
        ids: specifiers.map(resolve),
        callback: (modules) => (single ? callback(modules[0]) : callback(modules)),
      })
    },
    dispose(callback) {
      if (state.controller.signal.aborted) throw new Error('Cannot register cleanup on a disposed module.')
      state.disposers.push(callback)
    },
  }
}

/** 所有导入路径都必须到达 accept 边界；循环依赖通过 visited 去重。 */
export function planModuleUpdate(
  changed: readonly string[],
  dependencies: ReadonlyMap<string, ReadonlySet<string>>,
  states: ReadonlyMap<string, ModuleHotState>,
  roots: ReadonlySet<string>,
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
    if (states.get(id)?.selfAccepted) return
    if (roots.has(id)) unaccepted.add(id)
    for (const origin of importers.get(id) ?? []) {
      const accepted = states.get(origin)?.dependencies.some((entry) => entry.ids.includes(id))
      if (!accepted) visit(origin)
    }
  }
  for (const id of changed) visit(id)
  return { changed: [...changed], invalidated: [...invalidated], unaccepted: [...unaccepted] }
}
