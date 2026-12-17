import { isPluginResourceBundle, type ResourceBundle, type ResourceListener, type StoreReader } from '@lite-wiki/core'
import { isTextMimeType, mergeModuleAliasRecords } from '@lite-wiki/runtime'

export type ContentCatalog = ReturnType<typeof createContentCatalog>

/** 只保存编译所需的 ID、别名和入口。Store 的公开读取返回副本，连续草稿预览不反复复制整份快照。 */
export function createContentCatalog(store: StoreReader) {
  const runtimeModules = new Set(
    store
      .listResources()
      .filter(({ content }) => isTextMimeType(content.mimeType))
      .map(({ id }) => id)
  )
  const metadata = new Map<string, { aliases?: Readonly<Record<string, string>>; provider?: [string, string] }>()
  const put = (id: string, bundle: ResourceBundle | null) => {
    const manifest = bundle && isPluginResourceBundle(bundle) && bundle.enabled ? bundle.manifest : undefined
    const provider: [string, string] | undefined = manifest?.contentModules
      ? [manifest.id, manifest.contentModules]
      : undefined
    if (!bundle?.moduleAliases && !provider) return metadata.delete(id)
    metadata.set(id, { aliases: bundle?.moduleAliases, provider })
    return true
  }
  for (const bundle of store.listBundles()) put(bundle.id, bundle)
  const collect = () => {
    const sources = [...metadata.values()]
    return {
      aliases: mergeModuleAliasRecords(sources.map(({ aliases }) => aliases)),
      // 编译扩展只来自启用的插件，不要求插件声明或执行激活入口。
      providers: Object.fromEntries<string>(sources.flatMap(({ provider }) => (provider ? [provider] : [])))
    }
  }
  let directory = collect()
  return {
    runtimeModules,
    get aliases() {
      return directory.aliases
    },
    get providers() {
      return directory.providers
    },
    update({ changes, bundleIds }: Parameters<ResourceListener>[0]) {
      for (const { id, next } of changes) {
        if (next && isTextMimeType(next.content.mimeType)) runtimeModules.add(id)
        else runtimeModules.delete(id)
      }
      let changed = false
      for (const id of bundleIds) if (put(id, store.getBundle(id))) changed = true
      if (changed) directory = collect()
      return changed
    }
  }
}
