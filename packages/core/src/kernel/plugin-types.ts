export type Disposable = {
  dispose(): void
}

export type PluginId = string
export type CapabilityId = string
export type ContributionType = string

export type PluginDependencyList = readonly PluginId[]

export const pluginIdMaxLength = 214
const pluginIdPartPattern = '[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?'
export const pluginIdPattern = new RegExp(`^@${pluginIdPartPattern}/${pluginIdPartPattern}$`)

export function isPluginId(value: unknown): value is PluginId {
  return typeof value === 'string' && value.length <= pluginIdMaxLength && pluginIdPattern.test(value)
}

export function assertPluginId(value: unknown): asserts value is PluginId {
  if (typeof value !== 'string') throw new Error(`插件 ID 必须是字符串：${String(value)}`)
  if (value.length > pluginIdMaxLength) {
    throw new Error(`插件 ID 不能超过 ${pluginIdMaxLength} 个字符：${value}`)
  }
  if (!pluginIdPattern.test(value)) {
    throw new Error(`插件 ID 格式非法：${value}。格式应为 @scope/name。`)
  }
}

export type DiagnosticSeverity = 'info' | 'warning' | 'error'

export type Diagnostic = {
  code: string
  message: string
  severity: DiagnosticSeverity
  source?: string
  details?: unknown
}

export type DiagnosticSink = {
  report(diagnostic: Diagnostic): void
  list(): readonly Diagnostic[]
  subscribe(listener: (diagnostic: Diagnostic) => void): Disposable
}

export type CapabilityRegistry = {
  has(id: CapabilityId): boolean
  get<T>(id: CapabilityId): T
}

export type EventSubscription = {
  on<Payload>(type: string, listener: (payload: Payload) => void): Disposable
}

export type EventBus = EventSubscription & {
  emit<Payload>(type: string, payload: Payload): void
}

export type ContributionAccess = {
  get<T>(type: ContributionType, id: string): T | undefined
  list<T>(type: ContributionType): readonly { id: string; value: T }[]
}

export type ContributionRegistry = ContributionAccess & {
  register<T>(type: ContributionType, id: string, value: T): Disposable
}

export type PluginContext = {
  capabilities: CapabilityRegistry
  contributions: ContributionAccess
  events: EventSubscription
  pluginId: PluginId
  registerContribution<T>(type: ContributionType, id: string, value: T): Disposable
  registerEvent<Payload>(type: string, listener: (payload: Payload) => void): Disposable
  reportDiagnostic(diagnostic: Diagnostic): void
}

export type LiteWikiPlugin = {
  activate?(context: PluginContext): void | Promise<void>
  deactivate?(context: PluginContext): void | Promise<void>
  id: PluginId
  register(context: PluginContext): void | Promise<void>
  requires?: PluginDependencyList
  version: string
}
