export { PluginHost, type PluginHostOptions, type PluginHostState } from './plugin-host.ts'
export type {
  ActivePluginContext,
  CapabilityId,
  CapabilityRegistry,
  CommandAccess,
  CommandDefinition,
  CommandExecutionContext,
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
  PluginContext,
  PluginDependencyMap,
  PluginId,
} from './plugin-types.ts'
export * from './resources/index.ts'
export * from './locales/index.ts'
export type {
  ApplicationAssetManifest,
  ApplicationLocaleManifest,
  ApplicationManifest,
  ApplicationPluginDefinition,
  ApplicationPluginManifest,
  ApplicationResourceEntry,
  ApplicationShellContext,
  ApplicationShellContribution,
  ApplicationShellManifest,
  DraftPersistenceAdapter,
  WorkspaceHtmlSaveOptions,
  WorkspaceUiPlatformServices,
} from './application-types.ts'
export {
  applicationManifestPath,
  applicationResourcesSchemaVersion,
  applicationResourcesStoreName,
  localizationCapabilityId,
  modulePackSchemaVersion,
  modulePackStoreName,
  resourceStoreCapabilityId,
  systemMainPath,
  workspaceSeedsCapabilityId,
  workspaceUiPlatformCapabilityId,
} from './application.ts'
export { createPluginResourcePath } from './resources/resource-address.ts'
