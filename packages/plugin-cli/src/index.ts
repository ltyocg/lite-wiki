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

export {
  collectImplicitDependencyPlan,
  collectModuleBuildPlugins,
  definePluginBuild,
  loadPluginBuildHooks,
  type PluginBuildHook,
  type PluginDependencyPlanInput,
  type PluginImplicitDependencyPlan,
  type PluginModulePluginOptions
} from './build/hooks.ts'
