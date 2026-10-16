// Kernel 的公开入口只负责重新导出契约和少量创建/校验函数；实现细节留在各模块内。
export { PluginHost, type PluginHostOptions, type PluginHostState } from './plugin-host.ts'

// 插件生命周期、能力、贡献、诊断和事件相关契约。
export type {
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
  PluginDependencyList,
  PluginId,
} from './plugin-types.ts'
export {
  assertPluginId,
  bindCapability,
  defineCapability,
  isPluginId,
  pluginIdMaxLength,
  pluginIdPattern,
} from './plugin-types.ts'

// Resource Address、Resource Store 和资源引用解析契约。
export * from './resources/index.ts'

// Locale Registry 契约和创建函数。
export * from './locales/index.ts'

// 应用 Manifest 和 Shell 契约。
export type {
  ApplicationAssetManifest,
  ApplicationLocaleManifest,
  ApplicationManifest,
  ApplicationPluginDefinition,
  ApplicationPluginModule,
  ApplicationPluginManifest,
  ApplicationResourceEntry,
  ApplicationShellContext,
  ApplicationShellContribution,
  ApplicationShellManifest,
} from './application-types.ts'

// 应用运行时使用的固定地址、类型化 capability token、存储名和格式版本。
export {
  applicationManifestPath,
  applicationResourcesSchemaVersion,
  applicationResourcesStoreName,
  applicationStateSchemaVersion,
  applicationStateStoreName,
  localizationCapability,
  modulePackSchemaVersion,
  modulePackStoreName,
  resourceStoreCapability,
  systemMainPath,
} from './application.ts'

// 插件资源路径构造函数是资源地址模块中最常用的公开辅助 API。
export { createPluginResourcePath } from './resources/resource-address.ts'
