import type {
  ActivePluginContext,
  CapabilityId,
  CapabilityRegistry,
  CommandAccess,
  CommandDefinition,
  CommandRegistry,
  ContributionAccess,
  ContributionRegistry,
  ContributionType,
  Diagnostic,
  DiagnosticSink,
  Disposable,
  EventBus,
  EventSubscription,
  LiteWikiPlugin,
  PluginId,
} from './plugin-types.ts'

export type PluginHostState = 'created' | 'active' | 'failed' | 'stopped'

export type PluginHostOptions = {
  capabilities?: Readonly<Record<CapabilityId, unknown>>
  kernelVersion: string
}

type PluginRegistration = {
  activated: boolean
  context?: ActivePluginContext
  disposables: Disposable[]
  plugin: LiteWikiPlugin
}

export class PluginHost {
  readonly commands: CommandRegistry
  readonly contributions: ContributionRegistry
  readonly diagnostics: DiagnosticSink
  readonly events: EventBus

  private readonly capabilityRegistry: ReadonlyCapabilityRegistry
  private readonly commandAccess: CommandAccess
  private readonly contributionAccess: ContributionAccess
  private readonly eventSubscription: EventSubscription
  private readonly kernelVersion: string
  private readonly plugins = new Map<PluginId, PluginRegistration>()
  private activationOrder: LiteWikiPlugin[] = []
  private lifecycleState: PluginHostState = 'created'

  constructor(options: PluginHostOptions) {
    this.kernelVersion = options.kernelVersion
    this.capabilityRegistry = new ReadonlyCapabilityRegistry(options.capabilities ?? {})
    this.diagnostics = new DefaultDiagnosticSink()
    this.events = new DefaultEventBus()
    this.contributions = new DefaultContributionRegistry()
    this.commands = new DefaultCommandRegistry()
    this.commandAccess = {
      has: (id) => this.commands.has(id),
      execute: <Input, Output>(id: string, input: Input) => this.commands.execute<Input, Output>(id, input),
    }
    this.contributionAccess = {
      get: <T>(type: ContributionType, id: string) => this.contributions.get<T>(type, id),
      list: <T>(type: ContributionType) => this.contributions.list<T>(type),
    }
    this.eventSubscription = {
      on: <Payload>(type: string, listener: (payload: Payload) => void) => this.events.on(type, listener),
    }
  }

  get state(): PluginHostState {
    return this.lifecycleState
  }

  get<T>(capabilityId: CapabilityId): T {
    return this.capabilityRegistry.get<T>(capabilityId)
  }

  getPlugin(pluginId: PluginId): LiteWikiPlugin | undefined {
    return this.plugins.get(pluginId)?.plugin
  }

  listPlugins(): readonly LiteWikiPlugin[] {
    return [...this.plugins.values()].map(({ plugin }) => plugin)
  }

  register(plugin: LiteWikiPlugin): Disposable {
    if (this.lifecycleState !== 'created') {
      throw new Error(`插件宿主当前状态为 ${this.lifecycleState}，不能继续注册插件。`)
    }
    validatePlugin(plugin)
    if (this.plugins.has(plugin.id)) {
      throw new Error(`插件 ID 已注册：${plugin.id}`)
    }

    const registration: PluginRegistration = {
      activated: false,
      disposables: [],
      plugin,
    }
    this.plugins.set(plugin.id, registration)
    return createDisposable(() => {
      if (this.lifecycleState !== 'created') {
        throw new Error(`插件宿主当前状态为 ${this.lifecycleState}，不能移除插件。`)
      }
      this.plugins.delete(plugin.id)
    })
  }

  async start(): Promise<void> {
    if (this.lifecycleState === 'active') return
    if (this.lifecycleState !== 'created') {
      throw new Error(`插件宿主当前状态为 ${this.lifecycleState}，不能启动。`)
    }

    const order = resolvePluginOrder([...this.plugins.values()].map(({ plugin }) => plugin))
    const registered: PluginRegistration[] = []
    const activated: PluginRegistration[] = []
    try {
      for (const plugin of order) {
        const registration = this.plugins.get(plugin.id)
        if (!registration) throw new Error(`插件注册状态丢失：${plugin.id}`)
        registered.push(registration)
        const context = this.createContext(plugin, registration)
        registration.context = context
        await plugin.register(context)
      }

      for (const plugin of order) {
        const registration = this.plugins.get(plugin.id)
        if (!registration) throw new Error(`插件注册状态丢失：${plugin.id}`)
        if (!plugin.activate) {
          registration.activated = true
          activated.push(registration)
          continue
        }
        if (!registration.context) throw new Error(`插件上下文丢失：${plugin.id}`)
        await plugin.activate(registration.context)
        registration.activated = true
        activated.push(registration)
      }
      this.activationOrder = order
      this.lifecycleState = 'active'
    } catch (error) {
      let cleanupError: unknown
      try {
        await deactivateRegistrations(activated)
      } catch (deactivationError) {
        cleanupError = deactivationError
      } finally {
        disposeRegistrations(registered)
        this.lifecycleState = 'failed'
      }
      if (cleanupError) {
        this.diagnostics.report({
          code: 'plugin-cleanup-failed',
          details: cleanupError,
          message: `插件启动失败后的清理过程也失败：${formatUnknownError(cleanupError)}`,
          severity: 'error',
          source: 'lite-wiki.kernel',
        })
      }
      throw error
    }
  }

  async stop(): Promise<void> {
    if (this.lifecycleState === 'stopped') return
    if (this.lifecycleState === 'created') {
      this.lifecycleState = 'stopped'
      return
    }

    const registrations = this.activationOrder
      .slice()
      .reverse()
      .map((plugin) => this.plugins.get(plugin.id))
      .filter((registration): registration is PluginRegistration => registration !== undefined)
    let deactivationError: unknown
    try {
      await deactivateRegistrations(registrations)
    } catch (error) {
      deactivationError = error
    } finally {
      disposeRegistrations([...this.plugins.values()])
      this.activationOrder = []
      this.lifecycleState = 'stopped'
    }
    if (deactivationError) throw deactivationError
  }

  private createContext(plugin: LiteWikiPlugin, registration: PluginRegistration): ActivePluginContext {
    const track = (disposable: Disposable): Disposable => {
      registration.disposables.push(disposable)
      return disposable
    }
    return {
      capabilities: this.capabilityRegistry,
      commands: this.commandAccess,
      contributions: this.contributionAccess,
      events: this.eventSubscription,
      kernelVersion: this.kernelVersion,
      pluginId: plugin.id,
      registerCommand: (command) => track(this.commands.register(command)),
      registerContribution: (type, id, value) => track(this.contributions.register(type, id, value)),
      registerEvent: (type, listener) => track(this.events.on(type, listener)),
      reportDiagnostic: (diagnostic) => {
        this.diagnostics.report({
          ...diagnostic,
          source: diagnostic.source ?? plugin.id,
        })
      },
    }
  }
}

class ReadonlyCapabilityRegistry implements CapabilityRegistry {
  private readonly values: Readonly<Record<CapabilityId, unknown>>

  constructor(values: Readonly<Record<CapabilityId, unknown>>) {
    this.values = values
  }

  has(id: CapabilityId): boolean {
    return Object.prototype.hasOwnProperty.call(this.values, id)
  }

  get<T>(id: CapabilityId): T {
    if (!this.has(id)) throw new Error(`未提供插件能力：${id}`)
    return this.values[id] as T
  }
}

class DefaultDiagnosticSink implements DiagnosticSink {
  private readonly diagnostics: Diagnostic[] = []
  private readonly listeners = new Set<(diagnostic: Diagnostic) => void>()

  list(): readonly Diagnostic[] {
    return [...this.diagnostics]
  }

  report(diagnostic: Diagnostic): void {
    this.diagnostics.push(diagnostic)
    for (const listener of this.listeners) listener(diagnostic)
  }

  subscribe(listener: (diagnostic: Diagnostic) => void): Disposable {
    this.listeners.add(listener)
    return createDisposable(() => this.listeners.delete(listener))
  }
}

class DefaultCommandRegistry implements CommandRegistry {
  private readonly commands = new Map<string, CommandDefinition<unknown, unknown>>()

  has(id: string): boolean {
    return this.commands.has(id)
  }

  register<Input, Output>(command: CommandDefinition<Input, Output>): Disposable {
    if (this.commands.has(command.id)) throw new Error(`命令 ID 已注册：${command.id}`)
    this.commands.set(command.id, command as CommandDefinition<unknown, unknown>)
    return createDisposable(() => this.commands.delete(command.id))
  }

  async execute<Input, Output>(id: string, input: Input): Promise<Output> {
    const command = this.commands.get(id)
    if (!command) throw new Error(`未找到命令：${id}`)
    return (await command.execute(input, { pluginId: 'lite-wiki.kernel' })) as Output
  }
}

class DefaultEventBus implements EventBus {
  private readonly listeners = new Map<string, Set<(payload: unknown) => void>>()

  emit<Payload>(type: string, payload: Payload): void {
    for (const listener of this.listeners.get(type) ?? []) listener(payload)
  }

  on<Payload>(type: string, listener: (payload: Payload) => void): Disposable {
    let listeners = this.listeners.get(type)
    if (!listeners) {
      listeners = new Set()
      this.listeners.set(type, listeners)
    }
    listeners.add(listener as (payload: unknown) => void)
    return createDisposable(() => {
      listeners?.delete(listener as (payload: unknown) => void)
      if (listeners?.size === 0) this.listeners.delete(type)
    })
  }
}

class DefaultContributionRegistry implements ContributionRegistry {
  private readonly contributions = new Map<ContributionType, Map<string, unknown>>()

  get<T>(type: ContributionType, id: string): T | undefined {
    return this.contributions.get(type)?.get(id) as T | undefined
  }

  list<T>(type: ContributionType): readonly { id: string; value: T }[] {
    return [...(this.contributions.get(type)?.entries() ?? [])].map(([id, value]) => ({
      id,
      value: value as T,
    }))
  }

  register<T>(type: ContributionType, id: string, value: T): Disposable {
    let contributions = this.contributions.get(type)
    if (!contributions) {
      contributions = new Map()
      this.contributions.set(type, contributions)
    }
    if (contributions.has(id)) throw new Error(`贡献已注册：${type}/${id}`)
    contributions.set(id, value)
    return createDisposable(() => {
      contributions?.delete(id)
      if (contributions?.size === 0) this.contributions.delete(type)
    })
  }
}

function createDisposable(dispose: () => void): Disposable {
  let disposed = false
  return {
    dispose() {
      if (disposed) return
      disposed = true
      dispose()
    },
  }
}

function disposeRegistrations(registrations: readonly PluginRegistration[]): void {
  for (const registration of registrations.slice().reverse()) {
    for (const disposable of registration.disposables.slice().reverse()) disposable.dispose()
    registration.disposables = []
    registration.activated = false
    registration.context = undefined
  }
}

async function deactivateRegistrations(registrations: readonly PluginRegistration[]): Promise<void> {
  let firstError: unknown
  for (const registration of registrations) {
    if (!registration.activated || !registration.plugin.deactivate) continue
    if (!registration.context) throw new Error(`插件上下文丢失：${registration.plugin.id}`)
    try {
      await registration.plugin.deactivate(registration.context)
    } catch (error) {
      firstError ??= error
    } finally {
      registration.activated = false
    }
  }
  if (firstError) throw firstError
}

function resolvePluginOrder(plugins: readonly LiteWikiPlugin[]): LiteWikiPlugin[] {
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]))
  const visiting = new Set<PluginId>()
  const visited = new Set<PluginId>()
  const order: LiteWikiPlugin[] = []

  const visit = (plugin: LiteWikiPlugin, chain: readonly PluginId[]) => {
    if (visited.has(plugin.id)) return
    if (visiting.has(plugin.id)) {
      throw new Error(`插件依赖存在循环：${[...chain, plugin.id].join(' -> ')}`)
    }
    visiting.add(plugin.id)
    for (const [dependencyId, versionRange] of Object.entries(plugin.requires ?? {})) {
      const dependency = byId.get(dependencyId)
      if (!dependency) throw new Error(`插件 ${plugin.id} 缺少依赖：${dependencyId}`)
      if (!satisfiesVersion(dependency.version, versionRange)) {
        throw new Error(`插件 ${plugin.id} 需要 ${dependencyId}@${versionRange}，实际版本为 ${dependency.version}。`)
      }
      visit(dependency, [...chain, plugin.id])
    }
    for (const dependencyId of Object.keys(plugin.optional ?? {})) {
      const dependency = byId.get(dependencyId)
      if (dependency) visit(dependency, [...chain, plugin.id])
    }
    visiting.delete(plugin.id)
    visited.add(plugin.id)
    order.push(plugin)
  }

  for (const plugin of plugins) visit(plugin, [])
  return order
}

function satisfiesVersion(actualVersion: string, versionRange: string): boolean {
  const actual = parseVersion(actualVersion)
  const range = versionRange.trim()
  if (!actual) throw new Error(`插件版本格式非法：${actualVersion}`)
  if (range === '' || range === '*') return true
  if (range.startsWith('>=')) return compareVersions(actual, parseVersion(range.slice(2))) >= 0
  if (range.startsWith('^')) {
    const expected = parseVersion(range.slice(1))
    return expected !== null && compareVersions(actual, expected) >= 0 && actual.major === expected.major
  }
  if (range.startsWith('~')) {
    const expected = parseVersion(range.slice(1))
    return (
      expected !== null &&
      compareVersions(actual, expected) >= 0 &&
      actual.major === expected.major &&
      actual.minor === expected.minor
    )
  }
  const expected = parseVersion(range)
  return expected !== null && compareVersions(actual, expected) === 0
}

function parseVersion(value: string | null): { major: number; minor: number; patch: number } | null {
  if (!value) return null
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value.trim())
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  }
}

function compareVersions(
  left: { major: number; minor: number; patch: number },
  right: { major: number; minor: number; patch: number } | null,
): number {
  if (!right) return Number.NaN
  return left.major - right.major || left.minor - right.minor || left.patch - right.patch
}

function validatePlugin(plugin: LiteWikiPlugin): void {
  if (!plugin.id.trim()) throw new Error('插件 ID 不能为空。')
  if (!parseVersion(plugin.version)) throw new Error(`插件版本格式非法：${plugin.id}@${plugin.version}`)
  if (plugin.id.includes('/') || plugin.id.includes(' ')) throw new Error(`插件 ID 格式非法：${plugin.id}`)
}

function formatUnknownError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
