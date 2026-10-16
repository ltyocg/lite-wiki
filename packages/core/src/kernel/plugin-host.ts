import type {
  Capability,
  CapabilityBinding,
  CapabilityId,
  CapabilityRegistry,
  ContributionAccess,
  ContributionRegistry,
  ContributionType,
  Diagnostic,
  DiagnosticSink,
  EventSubscription,
  LiteWikiPlugin,
  PluginContext,
  PluginId,
} from './plugin-types.ts'
import { assertPluginId } from './plugin-types.ts'

/** 插件宿主的生命周期状态。 */
export type PluginHostState = 'created' | 'active' | 'failed' | 'stopped'

/** 创建插件宿主时注入的只读能力集合。 */
export interface PluginHostOptions {
  /** 经过 token 类型检查的能力实现列表。 */
  capabilities?: readonly CapabilityBinding[]
}

/** 宿主为每个插件保存的生命周期和自动清理状态。 */
interface PluginRegistration {
  /** 插件 activate 是否已经成功完成。 */
  activated: boolean
  /** 该插件专属的终止控制器，用于回收监听器和贡献。 */
  controller: AbortController
  /** 注册阶段创建、激活阶段复用的插件上下文。 */
  context?: PluginContext
  /** 插件实现本身。 */
  plugin: LiteWikiPlugin
}

/** 诊断事件只在宿主内部使用的事件类型。 */
const diagnosticEventType = 'diagnostic'

/**
 * 管理插件注册、依赖排序、生命周期和宿主扩展点。
 *
 * 插件资源都绑定到自己的 AbortSignal；停止宿主或启动回滚时终止该信号，
 * 让浏览器原生 EventTarget 和内核注册表自动完成大部分清理工作。
 */
export class PluginHost {
  /** 对外暴露的贡献注册表。 */
  readonly contributions: ContributionRegistry
  /** 对外暴露的诊断记录器。 */
  readonly diagnostics: DiagnosticSink
  /** 宿主事件目标；插件只能通过 PluginContext 获得订阅能力。 */
  readonly events: EventTarget

  /** 能力的只读实现，避免插件修改宿主能力映射。 */
  private readonly capabilityRegistry: ReadonlyCapabilityRegistry
  /** 仅提供查询的贡献视图，传给插件上下文。 */
  private readonly contributionAccess: ContributionAccess
  /** 仅提供订阅方法的事件视图，传给插件上下文。 */
  private readonly eventSubscription: EventSubscription
  /** 已注册插件及其生命周期状态。 */
  private readonly plugins = new Map<PluginId, PluginRegistration>()
  /** 成功完成注册的插件顺序，也是停机时的反向停用顺序来源。 */
  private activationOrder: LiteWikiPlugin[] = []
  /** 当前宿主生命周期状态。 */
  private lifecycleState: PluginHostState = 'created'

  /** 创建处于 created 状态的插件宿主。 */
  constructor(options: PluginHostOptions) {
    this.capabilityRegistry = new ReadonlyCapabilityRegistry(options.capabilities ?? [])
    this.diagnostics = new DefaultDiagnosticSink()
    this.events = new EventTarget()
    this.contributions = new DefaultContributionRegistry()
    this.contributionAccess = {
      get: <T>(type: ContributionType, id: string) => this.contributions.get<T>(type, id),
      list: <T>(type: ContributionType) => this.contributions.list<T>(type),
    }
    this.eventSubscription = createEventSubscription(this.events)
  }

  /** 返回宿主当前生命周期状态。 */
  get state(): PluginHostState {
    return this.lifecycleState
  }

  /** 获取指定 capability；不存在时抛出错误。 */
  get<T>(capability: Capability<T>): T {
    return this.capabilityRegistry.get(capability)
  }

  /** 按插件 ID 获取已注册插件；未注册时返回 undefined。 */
  getPlugin(pluginId: PluginId): LiteWikiPlugin | undefined {
    return this.plugins.get(pluginId)?.plugin
  }

  /** 返回当前已注册插件的快照。 */
  listPlugins(): readonly LiteWikiPlugin[] {
    return [...this.plugins.values()].map(({ plugin }) => plugin)
  }

  /**
   * 注册插件但不执行插件代码。
   *
   * 注册信号只负责在宿主尚未启动前撤销这次注册；插件自身的生命周期
   * 则使用 registration.controller 管理，二者不能混用。
   */
  register(
    plugin: LiteWikiPlugin,
    expectedMetadata?: Pick<LiteWikiPlugin, 'id' | 'version' | 'requires'>,
    options?: { signal?: AbortSignal },
  ): void {
    if (this.lifecycleState !== 'created') {
      throw new Error(`插件宿主当前状态为 ${this.lifecycleState}，不能继续注册插件。`)
    }
    options?.signal?.throwIfAborted()
    validatePlugin(plugin)
    if (expectedMetadata) assertPluginMetadata(plugin, expectedMetadata)
    if (this.plugins.has(plugin.id)) {
      throw new Error(`插件 ID 已注册：${plugin.id}`)
    }

    const registration: PluginRegistration = {
      activated: false,
      controller: new AbortController(),
      plugin,
    }
    this.plugins.set(plugin.id, registration)
    options?.signal?.addEventListener(
      'abort',
      () => {
        if (this.lifecycleState === 'created' && this.plugins.get(plugin.id)?.plugin === plugin) {
          this.plugins.delete(plugin.id)
        }
      },
      { once: true },
    )
  }

  /**
   * 按依赖顺序执行所有插件的 register 和 activate 阶段。
   *
   * 任一插件失败都会停用已经激活的插件、终止已经注册的插件资源，
   * 并把宿主置为 failed，避免留下一个部分可用的宿主。
   */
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
        abortRegistrations(registered)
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

  /**
   * 按激活顺序逆序停用插件，并终止所有插件生命周期信号。
   *
   * 清理仍会继续处理其他插件；最后重新抛出遇到的第一个停用错误。
   */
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
      abortRegistrations([...this.plugins.values()])
      this.activationOrder = []
      this.lifecycleState = 'stopped'
    }
    if (deactivationError) throw deactivationError
  }

  /** 创建绑定到单个插件生命周期的上下文。 */
  private createContext(plugin: LiteWikiPlugin, registration: PluginRegistration): PluginContext {
    return {
      capabilities: this.capabilityRegistry,
      contributions: this.contributionAccess,
      events: this.eventSubscription,
      pluginId: plugin.id,
      signal: registration.controller.signal,
      registerContribution: (type, id, value) =>
        this.contributions.register(type, id, value, { signal: registration.controller.signal }),
      registerEvent: <Payload>(type: string, listener: (payload: Payload) => void) => {
        const handleEvent = (event: Event) => listener((event as CustomEvent<Payload>).detail)
        this.events.addEventListener(type, handleEvent, { signal: registration.controller.signal })
      },
      reportDiagnostic: (diagnostic) => {
        this.diagnostics.report({
          ...diagnostic,
          source: diagnostic.source ?? plugin.id,
        })
      },
    }
  }
}

/** 只读能力注册表，避免插件通过对象引用修改 capability 集合。 */
class ReadonlyCapabilityRegistry implements CapabilityRegistry {
  /** capability ID 到实际能力实现的映射。 */
  private readonly values: ReadonlyMap<CapabilityId, unknown>

  /** 保存宿主注入的能力集合，并拒绝重复 ID。 */
  constructor(bindings: readonly CapabilityBinding[]) {
    const values = new Map<CapabilityId, unknown>()
    for (const { capability, value } of bindings) {
      if (values.has(capability.id)) throw new Error(`能力已注册：${capability.id}`)
      values.set(capability.id, value)
    }
    this.values = values
  }

  /** 判断能力是否存在。 */
  has<T>(capability: Capability<T>): boolean {
    return this.values.has(capability.id)
  }

  /** 获取能力并在不存在时给出明确错误。 */
  get<T>(capability: Capability<T>): T {
    if (!this.has(capability)) throw new Error(`未提供插件能力：${capability.id}`)
    return this.values.get(capability.id) as T
  }
}

/** 使用 EventTarget 保存诊断，并支持 AbortSignal 自动取消订阅。 */
class DefaultDiagnosticSink implements DiagnosticSink {
  /** 诊断历史；list 返回副本，避免外部修改。 */
  private readonly diagnostics: Diagnostic[] = []
  /** 诊断变更事件目标。 */
  private readonly events = new EventTarget()

  /** 返回当前诊断历史的浅副本。 */
  list(): readonly Diagnostic[] {
    return [...this.diagnostics]
  }

  /** 保存诊断并通知订阅者。 */
  report(diagnostic: Diagnostic): void {
    this.diagnostics.push(diagnostic)
    this.events.dispatchEvent(new CustomEvent(diagnosticEventType, { detail: diagnostic }))
  }

  /** 订阅后续诊断事件。 */
  subscribe(listener: (diagnostic: Diagnostic) => void, options?: { signal?: AbortSignal }): void {
    this.events.addEventListener(
      diagnosticEventType,
      (event) => listener((event as CustomEvent<Diagnostic>).detail),
      options,
    )
  }
}

/** 按贡献类型和 ID 管理插件扩展，并绑定插件 signal 自动移除。 */
class DefaultContributionRegistry implements ContributionRegistry {
  /** 每种贡献类型独立维护 ID 到值的映射。 */
  private readonly contributions = new Map<ContributionType, Map<string, unknown>>()

  /** 获取指定贡献。 */
  get<T>(type: ContributionType, id: string): T | undefined {
    return this.contributions.get(type)?.get(id) as T | undefined
  }

  /** 返回指定类型的贡献快照。 */
  list<T>(type: ContributionType): readonly { id: string; value: T }[] {
    return [...(this.contributions.get(type)?.entries() ?? [])].map(([id, value]) => ({
      id,
      value: value as T,
    }))
  }

  /** 注册贡献并在关联 signal 终止时移除它。 */
  register<T>(type: ContributionType, id: string, value: T, options?: { signal?: AbortSignal }): void {
    options?.signal?.throwIfAborted()
    let contributions = this.contributions.get(type)
    if (!contributions) {
      contributions = new Map()
      this.contributions.set(type, contributions)
    }
    if (contributions.has(id)) throw new Error(`贡献已注册：${type}/${id}`)
    contributions.set(id, value)
    options?.signal?.addEventListener(
      'abort',
      () => {
        if (contributions?.get(id) !== value) return
        contributions.delete(id)
        if (contributions.size === 0) this.contributions.delete(type)
      },
      { once: true },
    )
  }
}

/** 终止插件资源并清空宿主侧生命周期状态。 */
function abortRegistrations(registrations: readonly PluginRegistration[]): void {
  for (const registration of registrations.slice().reverse()) {
    registration.controller.abort()
    registration.activated = false
    registration.context = undefined
  }
}

/** 将 EventTarget 限制为只读订阅接口，并绑定 this。 */
function createEventSubscription(target: EventTarget): EventSubscription {
  return {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  }
}

/** 按传入顺序停用已激活插件，同时尽量完成全部清理。 */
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

/**
 * 对插件依赖执行稳定的深度优先拓扑排序。
 *
 * visiting 用于发现当前递归链上的循环，visited 用于避免重复遍历；
 * 依赖会先进入结果，因此 register 和 activate 都能看到已准备好的依赖。
 */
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
    for (const dependencyId of plugin.requires ?? []) {
      const dependency = byId.get(dependencyId)
      if (!dependency) throw new Error(`插件 ${plugin.id} 缺少依赖：${dependencyId}`)
      visit(dependency, [...chain, plugin.id])
    }
    visiting.delete(plugin.id)
    visited.add(plugin.id)
    order.push(plugin)
  }

  for (const plugin of plugins) visit(plugin, [])
  return order
}

/** 校验插件自身的 ID、版本和依赖 ID。 */
function validatePlugin(plugin: LiteWikiPlugin): void {
  assertPluginId(plugin.id)
  if (!plugin.version) throw new Error(`插件版本不能为空：${plugin.id}`)
  for (const dependencyId of plugin.requires ?? []) assertPluginId(dependencyId)
}

/** 校验构建期 Manifest 与运行时插件声明完全一致。 */
function assertPluginMetadata(
  plugin: LiteWikiPlugin,
  expectedMetadata: Pick<LiteWikiPlugin, 'id' | 'version' | 'requires'>,
): void {
  if (plugin.id !== expectedMetadata.id) {
    throw new Error(`插件 Manifest 与运行时插件 ID 不一致：Manifest 为 ${expectedMetadata.id}，运行时为 ${plugin.id}`)
  }
  if (plugin.version !== expectedMetadata.version) {
    throw new Error(
      `插件 Manifest 与运行时插件版本不一致：${plugin.id} 的 Manifest 为 ${expectedMetadata.version}，运行时为 ${plugin.version}`,
    )
  }
  if (!sameDependencyList(plugin.requires, expectedMetadata.requires)) {
    throw new Error(`插件 Manifest 与运行时插件依赖不一致：${plugin.id}`)
  }
}

/** 按声明顺序比较两个依赖列表，而不是把它们当作无序集合。 */
function sameDependencyList(left: LiteWikiPlugin['requires'], right: LiteWikiPlugin['requires']): boolean {
  const leftDependencies = left ?? []
  const rightDependencies = right ?? []
  return (
    leftDependencies.length === rightDependencies.length &&
    leftDependencies.every((dependencyId, index) => dependencyId === rightDependencies[index])
  )
}

/** 将 unknown 错误转换为适合诊断消息的字符串。 */
function formatUnknownError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
