import type { StoreItem } from './resources.ts'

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

/** 构建、运行时同步和导出共用的 HTML 渲染输入。 */
export interface PluginHtmlRenderContext {
  /** 当前完整的顶层 Store 快照；渲染器不得修改输入。 */
  items: readonly StoreItem[]
  /** 宿主提供的 DOM 文档；创建节点必须使用此文档，避免依赖浏览器全局。 */
  document: Document
}

/** 插件提供的一个 body 直接子节点。 */
export interface PluginHtmlContribution {
  /** 小写 HTML 标签名；不能使用文档结构标签 html、head 和 body。 */
  tagName: string

  /** 同步填充宿主创建的节点；使用 DOM API，不依赖全局 document、Node 模块或插件激活状态。 */
  render(context: PluginHtmlRenderContext, element: HTMLElement): void
}

const invalidContributionTags = new Set(['html', 'head', 'body'])

/** 校验声明式 HTML 输出，供 Build Host 和运行时宿主共用。 */
export function assertPluginHtmlContributions(plugin: Pick<Plugin, 'id' | 'html'>): void {
  if (plugin.html === undefined) return
  if (!Array.isArray(plugin.html)) throw new Error(`Plugin ${plugin.id} HTML contributions must be an array.`)
  for (const contribution of plugin.html) {
    if (
      !contribution ||
      typeof contribution.tagName !== 'string' ||
      !/^[a-z][a-z0-9-]*$/.test(contribution.tagName) ||
      invalidContributionTags.has(contribution.tagName)
    ) {
      throw new Error(`Plugin ${plugin.id} HTML contribution has an invalid tag name.`)
    }
    if (typeof contribution.render !== 'function') {
      throw new Error(`Plugin ${plugin.id} HTML contribution must provide a render function.`)
    }
  }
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
  if (typeof value !== 'string') throw new Error(`Plugin ID must be a string: ${String(value)}`)
  if (value.length > pluginIdMaxLength) {
    throw new Error(`Plugin ID cannot exceed ${pluginIdMaxLength} characters: ${value}`)
  }
  if (!pluginIdPattern.test(value)) {
    throw new Error(`Invalid plugin ID format: ${value}. Expected name or @scope/name.`)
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
  /** 返回当前已注册插件的快照。 */
  listPlugins(): readonly Plugin[]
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
export interface Plugin {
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
  /** 构建、运行时同步和 HTML 导出时生成的静态节点；在插件注册前即可调用。 */
  html?: readonly PluginHtmlContribution[]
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

/** 宿主为每个插件保存的生命周期和自动清理状态。 */
interface PluginHostRegistration {
  /** 插件 activate 是否已经成功完成。 */
  activated: boolean
  /** 该插件专属的终止控制器，用于回收监听器和贡献。 */
  controller: AbortController
  /** 注册阶段创建、激活阶段复用的插件上下文。 */
  context?: PluginContext
  /** 插件实现本身。 */
  plugin: Plugin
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

  /** 仅提供查询的贡献视图，传给插件上下文。 */
  #contributionAccess: ContributionAccess
  /** 仅提供订阅方法的事件视图，传给插件上下文。 */
  #eventSubscription: EventSubscription
  /** 已注册插件及其生命周期状态。 */
  #plugins = new Map<string, PluginHostRegistration>()
  /** 成功完成注册的插件顺序，也是停机时的反向停用顺序来源。 */
  #activationOrder: Plugin[] = []
  /** 当前宿主生命周期状态。 */
  #lifecycleState: PluginHostState = 'created'

  /** 创建处于 created 状态的插件宿主。 */
  constructor() {
    this.diagnostics = new DefaultDiagnosticSink()
    this.events = new EventTarget()
    this.contributions = new DefaultContributionRegistry()
    this.#contributionAccess = {
      get: <T>(key: string) => this.contributions.get<T>(key),
      list: () => this.contributions.list()
    }
    this.#eventSubscription = this.#createEventSubscription(this.events)
  }

  /** 返回宿主当前生命周期状态。 */
  get state(): PluginHostState {
    return this.#lifecycleState
  }

  /** 按插件 ID 获取已注册插件；未注册时返回 undefined。 */
  getPlugin(pluginId: string): Plugin | undefined {
    return this.#plugins.get(pluginId)?.plugin
  }

  /** 返回当前已注册插件的快照。 */
  listPlugins(): readonly Plugin[] {
    return [...this.#plugins.values()].map(({ plugin }) => plugin)
  }

  /**
   * 注册插件但不执行插件代码。
   *
   * 注册信号只负责在宿主尚未启动前撤销这次注册；插件自身的生命周期
   * 则使用 registration.controller 管理，二者不能混用。
   */
  register(
    plugin: Plugin,
    expectedMetadata?: Pick<Plugin, 'id' | 'version' | 'requires'>,
    options?: { signal?: AbortSignal }
  ): void {
    if (this.#lifecycleState !== 'created') {
      throw new Error(`Plugin host state is ${this.#lifecycleState}; cannot register more plugins.`)
    }
    options?.signal?.throwIfAborted()
    this.#validatePlugin(plugin)
    if (expectedMetadata) this.#assertPluginMetadata(plugin, expectedMetadata)
    if (this.#plugins.has(plugin.id)) {
      throw new Error(`Plugin ID already registered: ${plugin.id}`)
    }

    const registration: PluginHostRegistration = {
      activated: false,
      controller: new AbortController(),
      plugin
    }
    this.#plugins.set(plugin.id, registration)
    options?.signal?.addEventListener(
      'abort',
      () => {
        if (this.#lifecycleState === 'created' && this.#plugins.get(plugin.id)?.plugin === plugin) {
          this.#plugins.delete(plugin.id)
        }
      },
      { once: true }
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
      throw new Error(`Plugin host state is ${this.#lifecycleState}; cannot start.`)
    }

    const order = this.#resolvePluginOrder([...this.#plugins.values()].map(({ plugin }) => plugin))
    const registered: PluginHostRegistration[] = []
    const activated: PluginHostRegistration[] = []
    try {
      for (const plugin of order) {
        const registration = this.#plugins.get(plugin.id)
        if (!registration) throw new Error(`Plugin registration state lost: ${plugin.id}`)
        registered.push(registration)
        const context = this.#createContext(plugin, registration)
        registration.context = context
        await plugin.register(context)
      }

      for (const plugin of order) {
        const registration = this.#plugins.get(plugin.id)
        if (!registration) throw new Error(`Plugin registration state lost: ${plugin.id}`)
        if (!plugin.activate) {
          registration.activated = true
          activated.push(registration)
          continue
        }
        if (!registration.context) throw new Error(`Plugin context lost: ${plugin.id}`)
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
          message: `Cleanup after plugin startup failure also failed: ${this.#formatUnknownError(cleanupError)}`,
          severity: 'error',
          source: 'lite-wiki.core'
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
      .filter((registration): registration is PluginHostRegistration => registration !== undefined)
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
  #createContext(plugin: Plugin, registration: PluginHostRegistration): PluginContext {
    return {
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
          source: diagnostic.source ?? plugin.id
        })
      }
    }
  }

  #abortRegistrations(registrations: readonly PluginHostRegistration[]): void {
    // 逆序终止：清理顺序与激活顺序相反，后激活的插件先释放。
    for (const registration of registrations.slice().reverse()) {
      registration.controller.abort()
      registration.activated = false
      registration.context = undefined
    }
  }

  #createEventSubscription(target: EventTarget): EventSubscription {
    return {
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target)
    }
  }

  async #deactivateRegistrations(registrations: readonly PluginHostRegistration[]): Promise<void> {
    let firstError: unknown
    for (const registration of registrations) {
      if (!registration.activated || !registration.plugin.deactivate) continue
      if (!registration.context) throw new Error(`Plugin context lost: ${registration.plugin.id}`)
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

  #resolvePluginOrder(plugins: readonly Plugin[]): Plugin[] {
    const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]))
    const visiting = new Set<string>()
    const visited = new Set<string>()
    const order: Plugin[] = []

    const visit = (plugin: Plugin, chain: readonly string[]) => {
      if (visited.has(plugin.id)) return
      if (visiting.has(plugin.id)) {
        throw new Error(`Plugin dependency cycle: ${[...chain, plugin.id].join(' -> ')}`)
      }
      // DFS 排序保证依赖先于依赖者激活；visiting 集合保存递归栈上的节点，用来识别循环。
      visiting.add(plugin.id)
      for (const dependencyId of plugin.requires ?? []) {
        const dependency = byId.get(dependencyId)
        if (!dependency) throw new Error(`Plugin ${plugin.id} is missing dependency: ${dependencyId}`)
        visit(dependency, [...chain, plugin.id])
      }
      visiting.delete(plugin.id)
      visited.add(plugin.id)
      order.push(plugin)
    }

    for (const plugin of plugins) visit(plugin, [])
    return order
  }

  #validatePlugin(plugin: Plugin): void {
    assertPluginId(plugin.id)
    assertPluginHtmlContributions(plugin)
    if (!plugin.version) throw new Error(`Plugin version cannot be empty: ${plugin.id}`)
    for (const dependencyId of plugin.requires ?? []) assertPluginId(dependencyId)
  }

  #assertPluginMetadata(plugin: Plugin, expectedMetadata: Pick<Plugin, 'id' | 'version' | 'requires'>): void {
    if (plugin.id !== expectedMetadata.id) {
      throw new Error(
        `Plugin Manifest and runtime plugin ID mismatch: Manifest is ${expectedMetadata.id}, runtime is ${plugin.id}`
      )
    }
    if (plugin.version !== expectedMetadata.version) {
      throw new Error(
        `Plugin Manifest and runtime plugin version mismatch: Manifest for ${plugin.id} is ${expectedMetadata.version}, runtime is ${plugin.version}`
      )
    }
    if (!this.#sameDependencyList(plugin.requires, expectedMetadata.requires)) {
      throw new Error(`Plugin Manifest and runtime plugin dependency mismatch: ${plugin.id}`)
    }
  }

  // 逐位比较而不是排序后比较：依赖列表的顺序决定同层插件的激活顺序，顺序漂移也应视为 Manifest 不一致。
  #sameDependencyList(left: Plugin['requires'], right: Plugin['requires']): boolean {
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
      options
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
      value
    }))
  }

  /** 注册贡献并在关联 signal 终止时移除它。 */
  register<T>(key: string, value: T, options?: { signal?: AbortSignal }): void {
    options?.signal?.throwIfAborted()
    if (this.#contributions.has(key)) throw new Error(`Contribution already registered: ${key}`)
    this.#contributions.set(key, value)
    options?.signal?.addEventListener(
      'abort',
      () => {
        if (this.#contributions.get(key) !== value) return
        this.#contributions.delete(key)
      },
      { once: true }
    )
  }
}
