// LiteWiki Core 的统一公共入口。这里只转发公共 API，初始化由各自的宿主显式执行。
export { isTextMimeType } from '@lite-wiki/runtime'
export {
  type ApplicationHost,
  type ApplicationModuleLoader,
  type ApplicationModuleScope,
  type ApplicationPreparationHost,
  type ApplicationUIContext,
  defineApplicationUI,
  definePluginActivation,
  definePluginPreparation,
  type IApplicationUI,
  type PluginActivation,
  type PluginActivationContext,
  type PluginPreparation,
  type PluginPreparationContext,
  type SavedHtmlTransform
} from './application/contracts.ts'
export type { Localization, Translate, TranslationValues } from './localization.ts'
export {
  createPluginPackageManager,
  planApplicationUIChoices,
  type ApplicationUIChoice
} from './application/plugins.ts'
export {
  assertPluginId,
  assertPluginManifest,
  collectRequiredPlugins,
  createPluginResourcePath,
  isPluginId,
  planPluginActivation,
  type PluginDependencyRequirements,
  type PluginManifest
} from './kernel/plugin-manifest.ts'
export {
  assertPluginHtmlDefinition,
  definePluginHtml,
  type PluginHtmlDefinition,
  type PluginHtmlRenderer
} from './platform/html-definition.ts'
export * from './platform/html.ts'
export {
  type CoreResourceBundle,
  createResourceBundleSnapshot,
  dependencyChunkPrefix,
  dependencyChunksBundleId,
  type DependencyResourceBundle,
  flattenStoreItems,
  isPluginResourceBundle,
  isResourceBundle,
  type PluginResourceBundle,
  type Resource,
  type ResourceBase,
  type ResourceBundle,
  type ResourceBundleResolver,
  type ResourceBundleWrite,
  type ResourceChange,
  type ResourceContent,
  type ResourceFields,
  type ResourceListener,
  type ResourceQuery,
  ResourceStore,
  type ResourceSubscriptionOptions,
  type ResourceWrite,
  type StoreChange,
  type StoreItem,
  type StorePersistence,
  type StoreReader,
  type StoreWriter
} from './kernel/resources.ts'
export { adoptStyleSheet } from './platform/styles.ts'
