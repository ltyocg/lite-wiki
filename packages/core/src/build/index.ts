// 构建器和 HTML Runtime 之间的协议；不作为普通运行时插件 API 暴露。
export type {
  ApplicationAssetManifest,
  ApplicationLocaleManifest,
  ApplicationManifest,
  ApplicationPluginDefinition,
  ApplicationPluginManifest,
  ApplicationShellManifest,
  ApplicationWorkerDefinition,
  ResourceBundle,
} from '../kernel/application-types.ts'

export {
  applicationManifestPath,
  resourceBundleSchemaVersion,
  resourceBundleStoreName,
  systemMainPath,
} from '../kernel/application.ts'

export { assertPluginId, isPluginId } from '../kernel/plugin-types.ts'
