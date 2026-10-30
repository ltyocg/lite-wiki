export {
  buildPluginPackage,
  type PluginBuildFile,
  type PluginBuildManifest,
  type PluginBuildResult
} from './plugin-build.ts'
export {
  createPluginPackage,
  getPluginName,
  inspectPluginPackage,
  loadPluginPackage,
  loadPluginPackageSync,
  projectPluginManifest,
  resolvePluginDirectory,
  type LiteWikiPackageJson,
  type LoadedPluginPackage,
  type PluginCheckResult
} from './plugin-package.ts'
export { buildResourceBundleItems, toResources, type ResourceBundleBuildOptions } from './build/resource-bundles.ts'

export { type PluginBuildHook, loadPluginBuildHooks, createBuildInstrumentation } from './build/hooks.ts'
