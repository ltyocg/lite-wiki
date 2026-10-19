declare const capabilityValue: unique symbol

/** 插件声明的依赖插件 ID 列表，顺序同时决定相同依赖层级的稳定顺序。 */
export type PluginDependencyList = readonly string[]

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
  /** 在 register 完成后按依赖顺序激活插件。 */
  activate?(context: PluginContext): void | Promise<void>
  /** 在宿主停止或启动回滚时释放插件自己的运行时资源。 */
  deactivate?(context: PluginContext): void | Promise<void>
  /** 插件市场中的全局唯一身份。 */
  id: string
  /** 注册插件提供的贡献、事件和其他静态扩展。 */
  register(context: PluginContext): void | Promise<void>
  /** 必须先注册和激活的插件 ID。 */
  requires?: PluginDependencyList
  /** 插件自身声明的版本号。 */
  version: string
}
