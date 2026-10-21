declare const capabilityValue: unique symbol

/** 插件声明的依赖插件 ID 列表，顺序同时决定相同依赖层级的稳定顺序。 */
export type PluginDependencyList = readonly string[]

/** 插件声明的一项需要由应用加载的静态资源。 */
export interface PluginAsset {
  kind: 'classic-script' | 'stylesheet'
  path: string
}

/** 插件声明的一项 Resource Worker 构建入口。 */
export interface PluginWorker {
  bootstrap?: readonly string[]
  entry: string
  name: string
}

/**
 * 将能力的运行时 ID 和 TypeScript 类型绑定在一起的能力 token。
 *
 * capabilityValue 只存在于类型层，不会出现在运行时对象中；调用方因此
 * 只需要传入 token，Registry 就能自动推导出能力值的类型。
 */
export interface Capability<T> {
  readonly id: string
  readonly [capabilityValue]: T
}
/** 创建一个仅供宿主注入运行时服务的类型化 token。 */
export function defineCapability<T>(id: string): Capability<T> {
  return { id } as Capability<T>
}
/**
 * 将能力 token 和实现绑定，供 PluginHost 注入能力。
 *
 * 泛型关系在调用 bindCapability 时检查，宿主内部可以安全地擦除它，
 * 因为所有插件读取能力时都会再次通过同一个 token 恢复类型。
 */
export interface CapabilityBinding {
  readonly capability: Capability<unknown>
  readonly value: unknown
}

/** 创建一项经过类型检查的能力绑定。 */
export function bindCapability<T>(capability: Capability<T>, value: T): CapabilityBinding {
  return { capability, value }
}

/** npm package name 允许的最大长度。 */
const pluginIdMaxLength = 214

/** npm 新包名允许使用的小写 ASCII 字符集合。 */
const npmPackagePartPattern = '[a-z0-9._-]+'
const scopedPluginIdPattern = `@${npmPackagePartPattern}/(?!\\.)${npmPackagePartPattern}`
const unscopedPluginIdPattern = `(?![._-])(?!node_modules$|favicon\\.ico$)${npmPackagePartPattern}`

/**
 * 用于快速判断 npm package name 格式的正则表达式。
 *
 * Plugin ID 可以是 unscoped package name，也可以是 scoped package name。
 * unscoped name 不能以 `.`, `_`, `-` 开头，也不能使用 npm 保留名称；
 * scoped name 的 package 部分只禁止以点号开头。因此 `react`、
 * `@scope/-plugin` 和 `@scope/plugin-` 合法，`.react` 和 `node_modules`
 * 非法。
 */
const pluginIdPattern = new RegExp(`^(?:${scopedPluginIdPattern}|${unscopedPluginIdPattern})$`)

/** 判断未知输入是否满足插件 ID 的格式和长度约束。 */
export function isPluginId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= pluginIdMaxLength && pluginIdPattern.test(value)
}

/** 校验插件 ID，并在失败时抛出包含具体原因的错误。 */
export function assertPluginId(value: unknown): asserts value is string {
  if (typeof value !== 'string') throw new Error(`插件 ID 必须是字符串：${String(value)}`)
  if (value.length > pluginIdMaxLength) {
    throw new Error(`插件 ID 不能超过 ${pluginIdMaxLength} 个字符：${value}`)
  }
  if (!pluginIdPattern.test(value)) {
    throw new Error(`插件 ID 格式非法：${value}。格式应为 name 或 @scope/name。`)
  }
}

/** 诊断信息的严重程度。 */
export type DiagnosticSeverity = 'info' | 'warning' | 'error'

/** 宿主、插件或编译流程产生的一条可展示诊断。 */
export interface Diagnostic {
  /** 稳定的机器可读诊断代码。 */
  code: string
  /** 面向开发者或用户的诊断说明。 */
  message: string
  /** 诊断严重程度。 */
  severity: DiagnosticSeverity
  /** 产生诊断的插件或子系统；未提供时由宿主补充。 */
  source?: string
  /** 与诊断关联的原始错误或结构化上下文。 */
  details?: unknown
}

/** 诊断的记录和订阅接口。 */
export interface DiagnosticSink {
  /** 记录诊断，并通知当前订阅者。 */
  report(diagnostic: Diagnostic): void
  /** 返回当前诊断的快照，调用方不能通过它修改内部列表。 */
  list(): readonly Diagnostic[]
  /** 订阅后续诊断；signal 终止时由 EventTarget 自动解除订阅。 */
  subscribe(listener: (diagnostic: Diagnostic) => void, options?: { signal?: AbortSignal }): void
}

/** 只读的宿主运行时服务查询接口；插件之间的稳定 API 不通过这里传递。 */
export interface CapabilityRegistry {
  /** 判断指定能力是否已提供。 */
  has<T>(capability: Capability<T>): boolean
  /** 获取能力；能力不存在时抛错，而不是返回不明确的 undefined。 */
  get<T>(capability: Capability<T>): T
}

/** 暴露 EventTarget 订阅能力的最小接口，避免把 dispatch 权限交给插件。 */
export type EventSubscription = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>

/** 贡献的只读查询接口。 */
export interface ContributionAccess {
  /** 按全局 key 获取一个贡献。 */
  get<T>(key: string): T | undefined
  /** 获取全部贡献快照。 */
  list(): readonly { key: string; value: unknown }[]
}

/** Shell 可使用的只读宿主视图；不暴露插件注册和宿主生命周期控制。 */
export interface PluginHostAccess {
  /** 查询宿主提供的能力。 */
  get<T>(capability: Capability<T>): T
  /** 返回当前已注册插件的快照。 */
  listPlugins(): readonly LiteWikiPlugin[]
  /** 查询已注册贡献，但不直接暴露注册权限。 */
  readonly contributions: ContributionAccess
  /** Shell 需要的宿主事件目标。 */
  readonly events: EventTarget
}

/** 在查询接口上增加注册能力的宿主内部接口。 */
export interface ContributionRegistry extends ContributionAccess {
  /** 注册贡献；关联 signal 终止后会自动移除该贡献。 */
  register<T>(key: string, value: T, options?: { signal?: AbortSignal }): void
}

/** 插件生命周期内可使用的宿主上下文。 */
export interface PluginContext {
  /** 查询宿主提供的内置运行时服务；插件 API 应通过公开模块直接 import。 */
  capabilities: CapabilityRegistry
  /** 查询已注册贡献，但不直接暴露注册权限。 */
  contributions: ContributionAccess
  /** 订阅宿主事件，但不直接暴露事件派发权限。 */
  events: EventSubscription
  /** 当前插件的身份。 */
  pluginId: string
  /** 插件生命周期信号；插件停止时会被宿主终止。 */
  signal: AbortSignal
  /** 注册一个由当前插件生命周期托管的贡献。 */
  registerContribution<T>(key: string, value: T): void
  /** 注册一个由当前插件生命周期托管的自定义事件监听器。 */
  registerEvent<Payload>(type: string, listener: (payload: Payload) => void): void
  /** 上报一条默认归属于当前插件的诊断。 */
  reportDiagnostic(diagnostic: Diagnostic): void
}

/** LiteWiki 插件的公开运行时契约。 */
export interface LiteWikiPlugin {
  /** 应用启动前需要加载的静态资源。 */
  assets?: readonly PluginAsset[]
  /** 在 register 完成后按依赖顺序激活插件。 */
  activate?(context: PluginContext): void | Promise<void>
  /** 在宿主停止或启动回滚时释放插件自己的运行时资源。 */
  deactivate?(context: PluginContext): void | Promise<void>
  /** 插件市场中的全局唯一身份。 */
  id: string
  /** 是否提供应用 Shell 挂载入口。 */
  shell?: boolean
  /** 注册插件提供的贡献、事件和其他静态扩展。 */
  register(context: PluginContext): void | Promise<void>
  /** 必须先注册和激活的插件 ID。 */
  requires?: PluginDependencyList
  /** 插件自身声明的版本号。 */
  version: string
  /** 插件声明的 Resource Worker。 */
  workers?: readonly PluginWorker[]
}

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
  #capabilityRegistry: ReadonlyCapabilityRegistry
  /** 仅提供查询的贡献视图，传给插件上下文。 */
  #contributionAccess: ContributionAccess
  /** 仅提供订阅方法的事件视图，传给插件上下文。 */
  #eventSubscription: EventSubscription
  /** 已注册插件及其生命周期状态。 */
  #plugins = new Map<string, PluginRegistration>()
  /** 成功完成注册的插件顺序，也是停机时的反向停用顺序来源。 */
  #activationOrder: LiteWikiPlugin[] = []
  /** 当前宿主生命周期状态。 */
  #lifecycleState: PluginHostState = 'created'

  /** 创建处于 created 状态的插件宿主。 */
  constructor(options: PluginHostOptions) {
    this.#capabilityRegistry = new ReadonlyCapabilityRegistry(options.capabilities ?? [])
    this.diagnostics = new DefaultDiagnosticSink()
    this.events = new EventTarget()
    this.contributions = new DefaultContributionRegistry()
    this.#contributionAccess = {
      get: <T>(key: string) => this.contributions.get<T>(key),
      list: () => this.contributions.list(),
    }
    this.#eventSubscription = this.#createEventSubscription(this.events)
  }

  /** 返回宿主当前生命周期状态。 */
  get state(): PluginHostState {
    return this.#lifecycleState
  }

  /** 获取指定 capability；不存在时抛出错误。 */
  get<T>(capability: Capability<T>): T {
    return this.#capabilityRegistry.get(capability)
  }

  /** 按插件 ID 获取已注册插件；未注册时返回 undefined。 */
  getPlugin(pluginId: string): LiteWikiPlugin | undefined {
    return this.#plugins.get(pluginId)?.plugin
  }

  /** 返回当前已注册插件的快照。 */
  listPlugins(): readonly LiteWikiPlugin[] {
    return [...this.#plugins.values()].map(({ plugin }) => plugin)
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
    if (this.#lifecycleState !== 'created') {
      throw new Error(`插件宿主当前状态为 ${this.#lifecycleState}，不能继续注册插件。`)
    }
    options?.signal?.throwIfAborted()
    this.#validatePlugin(plugin)
    if (expectedMetadata) this.#assertPluginMetadata(plugin, expectedMetadata)
    if (this.#plugins.has(plugin.id)) {
      throw new Error(`插件 ID 已注册：${plugin.id}`)
    }

    const registration: PluginRegistration = {
      activated: false,
      controller: new AbortController(),
      plugin,
    }
    this.#plugins.set(plugin.id, registration)
    options?.signal?.addEventListener(
      'abort',
      () => {
        if (this.#lifecycleState === 'created' && this.#plugins.get(plugin.id)?.plugin === plugin) {
          this.#plugins.delete(plugin.id)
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
    if (this.#lifecycleState === 'active') return
    if (this.#lifecycleState !== 'created') {
      throw new Error(`插件宿主当前状态为 ${this.#lifecycleState}，不能启动。`)
    }

    const order = this.#resolvePluginOrder([...this.#plugins.values()].map(({ plugin }) => plugin))
    const registered: PluginRegistration[] = []
    const activated: PluginRegistration[] = []
    try {
      for (const plugin of order) {
        const registration = this.#plugins.get(plugin.id)
        if (!registration) throw new Error(`插件注册状态丢失：${plugin.id}`)
        registered.push(registration)
        const context = this.#createContext(plugin, registration)
        registration.context = context
        await plugin.register(context)
      }

      for (const plugin of order) {
        const registration = this.#plugins.get(plugin.id)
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
      this.#activationOrder = order
      this.#lifecycleState = 'active'
    } catch (error) {
      let cleanupError: unknown
      try {
        await this.#deactivateRegistrations(activated)
      } catch (deactivationError) {
        cleanupError = deactivationError
      } finally {
        this.#abortRegistrations(registered)
        this.#lifecycleState = 'failed'
      }
      if (cleanupError) {
        this.diagnostics.report({
          code: 'plugin-cleanup-failed',
          details: cleanupError,
          message: `插件启动失败后的清理过程也失败：${this.#formatUnknownError(cleanupError)}`,
          severity: 'error',
          source: 'lite-wiki.core',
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
    if (this.#lifecycleState === 'stopped') return
    if (this.#lifecycleState === 'created') {
      this.#lifecycleState = 'stopped'
      return
    }

    const registrations = this.#activationOrder
      .slice()
      .reverse()
      .map((plugin) => this.#plugins.get(plugin.id))
      .filter((registration): registration is PluginRegistration => registration !== undefined)
    let deactivationError: unknown
    try {
      await this.#deactivateRegistrations(registrations)
    } catch (error) {
      deactivationError = error
    } finally {
      this.#abortRegistrations([...this.#plugins.values()])
      this.#activationOrder = []
      this.#lifecycleState = 'stopped'
    }
    if (deactivationError) throw deactivationError
  }

  /** 创建绑定到单个插件生命周期的上下文。 */
  #createContext(plugin: LiteWikiPlugin, registration: PluginRegistration): PluginContext {
    return {
      capabilities: this.#capabilityRegistry,
      contributions: this.#contributionAccess,
      events: this.#eventSubscription,
      pluginId: plugin.id,
      signal: registration.controller.signal,
      registerContribution: (key, value) =>
        this.contributions.register(key, value, { signal: registration.controller.signal }),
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

  #abortRegistrations(registrations: readonly PluginRegistration[]): void {
    for (const registration of registrations.slice().reverse()) {
      registration.controller.abort()
      registration.activated = false
      registration.context = undefined
    }
  }

  #createEventSubscription(target: EventTarget): EventSubscription {
    return {
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
    }
  }

  async #deactivateRegistrations(registrations: readonly PluginRegistration[]): Promise<void> {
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

  #resolvePluginOrder(plugins: readonly LiteWikiPlugin[]): LiteWikiPlugin[] {
    const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]))
    const visiting = new Set<string>()
    const visited = new Set<string>()
    const order: LiteWikiPlugin[] = []

    const visit = (plugin: LiteWikiPlugin, chain: readonly string[]) => {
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

  #validatePlugin(plugin: LiteWikiPlugin): void {
    assertPluginId(plugin.id)
    if (!plugin.version) throw new Error(`插件版本不能为空：${plugin.id}`)
    for (const dependencyId of plugin.requires ?? []) assertPluginId(dependencyId)
  }

  #assertPluginMetadata(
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
    if (!this.#sameDependencyList(plugin.requires, expectedMetadata.requires)) {
      throw new Error(`插件 Manifest 与运行时插件依赖不一致：${plugin.id}`)
    }
  }

  #sameDependencyList(left: LiteWikiPlugin['requires'], right: LiteWikiPlugin['requires']): boolean {
    const leftDependencies = left ?? []
    const rightDependencies = right ?? []
    return (
      leftDependencies.length === rightDependencies.length &&
      leftDependencies.every((dependencyId, index) => dependencyId === rightDependencies[index])
    )
  }

  #formatUnknownError(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
  }
}

/** 只读能力注册表，避免插件通过对象引用修改 capability 集合。 */
class ReadonlyCapabilityRegistry implements CapabilityRegistry {
  /** capability ID 到实际能力实现的映射。 */
  #values: ReadonlyMap<string, unknown>

  /** 保存宿主注入的能力集合，并拒绝重复 ID。 */
  constructor(bindings: readonly CapabilityBinding[]) {
    const values = new Map<string, unknown>()
    for (const { capability, value } of bindings) {
      if (values.has(capability.id)) throw new Error(`能力已注册：${capability.id}`)
      values.set(capability.id, value)
    }
    this.#values = values
  }

  /** 判断能力是否存在。 */
  has<T>(capability: Capability<T>): boolean {
    return this.#values.has(capability.id)
  }

  /** 获取能力并在不存在时给出明确错误。 */
  get<T>(capability: Capability<T>): T {
    if (!this.has(capability)) throw new Error(`未提供插件能力：${capability.id}`)
    return this.#values.get(capability.id) as T
  }
}

/** 使用 EventTarget 保存诊断，并支持 AbortSignal 自动取消订阅。 */
class DefaultDiagnosticSink implements DiagnosticSink {
  /** 诊断历史；list 返回副本，避免外部修改。 */
  #diagnostics: Diagnostic[] = []
  /** 诊断变更事件目标。 */
  #events = new EventTarget()

  /** 返回当前诊断历史的浅副本。 */
  list(): readonly Diagnostic[] {
    return [...this.#diagnostics]
  }

  /** 保存诊断并通知订阅者。 */
  report(diagnostic: Diagnostic): void {
    this.#diagnostics.push(diagnostic)
    this.#events.dispatchEvent(new CustomEvent(diagnosticEventType, { detail: diagnostic }))
  }

  /** 订阅后续诊断事件。 */
  subscribe(listener: (diagnostic: Diagnostic) => void, options?: { signal?: AbortSignal }): void {
    this.#events.addEventListener(
      diagnosticEventType,
      (event) => listener((event as CustomEvent<Diagnostic>).detail),
      options,
    )
  }
}

/** 按全局 key 管理插件扩展，并绑定插件 signal 自动移除。 */
class DefaultContributionRegistry implements ContributionRegistry {
  /** 全局贡献 key 到值的映射。 */
  #contributions = new Map<string, unknown>()

  /** 获取指定贡献。 */
  get<T>(key: string): T | undefined {
    return this.#contributions.get(key) as T | undefined
  }

  /** 返回全部贡献快照。 */
  list(): readonly { key: string; value: unknown }[] {
    return [...this.#contributions.entries()].map(([key, value]) => ({
      key,
      value,
    }))
  }

  /** 注册贡献并在关联 signal 终止时移除它。 */
  register<T>(key: string, value: T, options?: { signal?: AbortSignal }): void {
    options?.signal?.throwIfAborted()
    if (this.#contributions.has(key)) throw new Error(`贡献已注册：${key}`)
    this.#contributions.set(key, value)
    options?.signal?.addEventListener(
      'abort',
      () => {
        if (this.#contributions.get(key) !== value) return
        this.#contributions.delete(key)
      },
      { once: true },
    )
  }
}
