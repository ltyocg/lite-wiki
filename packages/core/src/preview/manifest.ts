import { isPluginResourceBundle, type StoreReader } from '../resources.ts'
import { listStoreBundlesRaw } from '../store-internal.ts'

/** 插件 ID -> 内容模块提供者入口；不要求插件已经激活。 */
export function collectContentModuleProviders(resourceStore: StoreReader): Record<string, string> {
  return Object.fromEntries(
    listStoreBundlesRaw(resourceStore).flatMap((bundle) =>
      isPluginResourceBundle(bundle) && bundle.manifest.contentModules
        ? [[bundle.manifest.id, bundle.manifest.contentModules]]
        : []
    )
  )
}

/** 精确收集内容模块入口，避免整插件前缀涌入 Worker。 */
export function collectPreviewWorkerModuleIds(resourceStore: StoreReader): Set<string> {
  return new Set(Object.values(collectContentModuleProviders(resourceStore)))
}
