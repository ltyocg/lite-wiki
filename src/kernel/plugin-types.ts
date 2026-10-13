export type Disposable = {
  dispose(): void
}

export type PluginId = string
export type CapabilityId = string
export type ContributionType = string

export type PluginDependencyMap = Readonly<Record<PluginId, string>>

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

export type CommandExecutionContext = {
  pluginId: PluginId
}

export type CommandDefinition<Input = unknown, Output = unknown> = {
  id: string
  execute(input: Input, context: CommandExecutionContext): Output | Promise<Output>
}

export type CommandRegistry = {
  has(id: string): boolean
  register<Input, Output>(command: CommandDefinition<Input, Output>): Disposable
  execute<Input, Output>(id: string, input: Input): Promise<Output>
}

export type EventBus = {
  emit<Payload>(type: string, payload: Payload): void
  on<Payload>(type: string, listener: (payload: Payload) => void): Disposable
}

export type ContributionRegistry = {
  get<T>(type: ContributionType, id: string): T | undefined
  list<T>(type: ContributionType): readonly { id: string; value: T }[]
  register<T>(type: ContributionType, id: string, value: T): Disposable
}

export type PluginContext = {
  capabilities: CapabilityRegistry
  commands: CommandRegistry
  contributions: ContributionRegistry
  events: EventBus
  kernelVersion: string
  pluginId: PluginId
  registerCommand<Input, Output>(command: CommandDefinition<Input, Output>): Disposable
  registerContribution<T>(type: ContributionType, id: string, value: T): Disposable
  registerEvent<Payload>(type: string, listener: (payload: Payload) => void): Disposable
  reportDiagnostic(diagnostic: Diagnostic): void
}

export type ActivePluginContext = PluginContext

export type LiteWikiPlugin = {
  activate?(context: ActivePluginContext): void | Promise<void>
  deactivate?(context: ActivePluginContext): void | Promise<void>
  id: PluginId
  optional?: PluginDependencyMap
  register(context: PluginContext): void | Promise<void>
  requires?: PluginDependencyMap
  version: string
}
