import { assertPreviewContentTypes, assertPreviewImportResolvers } from '../plugins/manifest.ts'
import { isPluginResourceBundle, type StoreReader } from '../resources.ts'

/** 从插件 Bundle 的 manifest 收集已注册的 resolver 名称；每次编译时读取，store 热更新后自然生效。 */
export function collectPreviewImportResolvers(resourceStore: StoreReader): readonly string[] {
  const names = resourceStore
    .listBundles()
    .flatMap((bundle) => (isPluginResourceBundle(bundle) ? (bundle.manifest.importResolvers ?? []) : []))
  assertPreviewImportResolvers(names)
  return names
}

/** 从插件 Bundle 的 manifest 收集 contentType -> handler 模块映射；每次编译时读取，store 热更新后自然生效。 */
export function collectPreviewContentHandlers(resourceStore: StoreReader): Record<string, string> {
  const entries = resourceStore
    .listBundles()
    .flatMap((bundle) => (isPluginResourceBundle(bundle) ? (bundle.manifest.contentTypes ?? []) : []))
  assertPreviewContentTypes(entries)
  return Object.fromEntries(entries.map((entry) => [entry.contentType, entry.module]))
}

/** 应用内声明的依赖解析模块 ResourceId；缺失说明组装不完整。 */
export function requirePreviewDependencyResolverModuleId(resourceStore: StoreReader): string {
  for (const bundle of resourceStore.listBundles()) {
    if (!isPluginResourceBundle(bundle)) continue
    if (bundle.manifest.dependencyResolver !== undefined) return bundle.manifest.dependencyResolver
  }
  throw new Error('No plugin declares a preview dependency resolver module.')
}

/** 插件 manifest 声明的 contentTypes handler 与 dependencyResolver 模块 ResourceId；精确收集，避免整插件前缀涌入 Worker。 */
export function collectPreviewWorkerModuleIds(resourceStore: StoreReader): Set<string> {
  const ids = new Set<string>()
  for (const bundle of resourceStore.listBundles()) {
    if (!isPluginResourceBundle(bundle)) continue
    for (const entry of bundle.manifest.contentTypes ?? []) ids.add(entry.module)
    if (bundle.manifest.dependencyResolver !== undefined) ids.add(bundle.manifest.dependencyResolver)
  }
  return ids
}
