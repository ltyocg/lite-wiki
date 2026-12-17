import {
  isJavaScriptMimeType,
  iterateRuntimeModuleRequests,
  mergeModuleAliasRecords,
  precompiledModuleMimeType
} from '@lite-wiki/runtime'
import {
  assertPluginId,
  collectRequiredPlugins,
  planPluginActivation,
  type PluginManifest
} from '../kernel/plugin-manifest.ts'
import {
  dependencyChunkPrefix,
  dependencyChunksBundleId,
  type DependencyResourceBundle,
  isPluginResourceBundle,
  isResourceBundle,
  parseStoreSnapshot,
  type PluginResourceBundle,
  type Resource,
  type ResourceStore,
  type StoreItem
} from '../kernel/resources.ts'
import { editStorePackages } from '../kernel/store-internal.ts'

/** 插件包策略与 Store 的普通资源写入分离。每次操作通过 Store 原子提交至多一次。 */
export function createPluginPackageManager(
  store: ResourceStore,
  validateComposition?: (plugins: readonly PluginManifest[]) => void
) {
  const edit = <T>(plan: (items: readonly StoreItem[]) => { items?: StoreItem[]; result: T }): T =>
    editStorePackages(store, (items) => {
      const next = plan(items)
      if (next.items) {
        const enabled = next.items.flatMap((item) =>
          isResourceBundle(item) && isPluginResourceBundle(item) && item.enabled ? [item.manifest] : []
        )
        planPluginActivation(enabled)
        validateComposition?.(enabled)
      }
      return next
    })
  return {
    /** 安装独立构建输出的 resource-bundles.json。 */
    install(snapshot: unknown, options: { enabled?: boolean; expectedId?: string } = {}): PluginResourceBundle {
      return edit((items) => planInstall(items, snapshot, options))
    },
    /** 移除包及其覆盖项；不回收其他插件可能使用的共享依赖。 */
    uninstall(pluginId: string): void {
      edit((items) => ({ items: planUninstall(items, pluginId), result: undefined }))
    },
    /** 校验最终的启用组合，只变更启用标记。 */
    setEnabled(pluginIds: readonly string[], enabled: boolean): void {
      edit((items) => ({ items: planEnabled(items, pluginIds, enabled), result: undefined }))
    }
  }
}

function planEnabled(items: readonly StoreItem[], pluginIds: readonly string[], enabled: boolean) {
  const remaining = new Set(pluginIds)
  let changed = false
  const nextItems = items.map((item) => {
    if (!isResourceBundle(item) || !isPluginResourceBundle(item) || !remaining.delete(item.manifest.id)) return item
    if (item.enabled === enabled) return item
    changed = true
    return { ...item, enabled }
  })
  if (remaining.size > 0) throw new Error(`Plugin not installed: ${[...remaining].join(', ')}`)
  return changed ? nextItems : undefined
}

function planInstall(
  current: readonly StoreItem[],
  snapshot: unknown,
  { enabled, expectedId }: { enabled?: boolean; expectedId?: string }
) {
  const incoming = parseStoreSnapshot(snapshot)
  const plugins = incoming.filter((item) => isResourceBundle(item) && isPluginResourceBundle(item))
  if (
    plugins.length !== 1 ||
    incoming.some((item) => !isResourceBundle(item) || !['plugin', 'dependency'].includes(item.bundleType))
  ) {
    throw new Error('A plugin archive must contain one Plugin Bundle and only its dependency Bundles.')
  }
  for (const item of incoming) {
    if (!isResourceBundle(item) || item.readonly !== true || item.entries.some(({ readonly }) => readonly !== true)) {
      throw new Error(`A plugin archive must contain only readonly bundles and resources: ${item.id}`)
    }
  }
  const plugin = plugins[0]
  if (expectedId !== undefined && plugin.manifest.id !== expectedId)
    throw new Error(`Expected plugin ${expectedId}, found ${plugin.manifest.id}.`)
  plugin.enabled = enabled ?? plugin.enabled
  if (current.some(({ id }) => id === plugin.id)) throw new Error(`Plugin is already installed: ${plugin.manifest.id}`)

  const installed = current.filter((item) => isResourceBundle(item) && isPluginResourceBundle(item))
  const candidatePlugins = [...installed, plugin]
  collectRequiredPlugins(
    candidatePlugins.map(({ manifest }) => manifest),
    [plugin.manifest.id]
  )
  const installedDependencies = current.filter(isDependencyBundle)
  const dependencies = new Map(installedDependencies.map((bundle) => [bundle.id, bundle]))
  for (const bundle of incoming.filter(isDependencyBundle)) {
    assertInstallableDependency(bundle)
    dependencies.set(bundle.id, mergeDependencyBundles(dependencies.get(bundle.id), bundle))
  }
  assertPluginDependencyRequirements(plugin.manifest, dependencies)
  // 已复用的入口可能连接的是旧构建的私有块。不留下只被本次丢弃入口引用的块。
  retainDependencyChunks(
    dependencies,
    installedDependencies.find(({ id }) => id === dependencyChunksBundleId)?.entries ?? []
  )
  const installedIds = new Set(installedDependencies.map(({ id }) => id))
  const items = current.flatMap((item): StoreItem[] => {
    if (!isDependencyBundle(item)) return [item]
    const bundle = dependencies.get(item.id)
    return bundle ? [bundle] : []
  })
  items.push(...[...dependencies.values()].filter(({ id }) => !installedIds.has(id)), plugin)
  return { items, result: structuredClone(plugin) }
}

function planUninstall(items: readonly StoreItem[], pluginId: string) {
  assertPluginId(pluginId)
  const bundleId = `$:/plugins/${pluginId}`
  const target = items.find((item) => isResourceBundle(item) && item.id === bundleId)
  if (!target) return
  if (!isResourceBundle(target) || !isPluginResourceBundle(target)) throw new Error(`Not a Plugin Bundle: ${bundleId}`)
  for (const item of items) {
    if (
      isResourceBundle(item) &&
      isPluginResourceBundle(item) &&
      item !== target &&
      item.manifest.pluginDependencies.includes(pluginId)
    ) {
      throw new Error(`Plugin ${pluginId} is required by ${item.manifest.id}.`)
    }
  }

  const owns = (id: string) => id.startsWith(`${bundleId}/`)
  const nextItems = items
    .filter(({ id }) => id !== bundleId && !owns(id))
    .map((item) => {
      if (!isResourceBundle(item) || !item.entries.some(({ id }) => owns(id))) return item
      const entries = item.entries.filter(({ id }) => !owns(id))
      const moduleAliases =
        item.moduleAliases && Object.fromEntries(Object.entries(item.moduleAliases).filter(([, id]) => !owns(id)))
      return { ...item, entries, ...(moduleAliases ? { moduleAliases } : {}) }
    })
  return nextItems
}

function isDependencyBundle(item: StoreItem): item is DependencyResourceBundle {
  return isResourceBundle(item) && item.bundleType === 'dependency'
}

function assertInstallableDependency(bundle: DependencyResourceBundle): void {
  const invalid = () => new Error(`Invalid dependency archive Bundle: ${bundle.id}`)
  const aliases = Object.keys(bundle.moduleAliases)
  if (bundle.id === dependencyChunksBundleId) {
    if (aliases.length || bundle.entries.some(({ id }) => !id.startsWith(dependencyChunkPrefix))) throw invalid()
  } else {
    if (bundle.id !== `$:/dependencies/${bundle.title}` || !aliases.length) throw invalid()
    assertPluginId(bundle.title)
    if (aliases.some((alias) => alias !== bundle.title && !alias.startsWith(`${bundle.title}/`))) throw invalid()
    const publicIds = new Set(Object.values(bundle.moduleAliases))
    if (
      bundle.entries.some(
        ({ id }) => !id.startsWith('$:/dependencies/') || id.startsWith(dependencyChunkPrefix) || !publicIds.has(id)
      )
    ) {
      throw invalid()
    }
  }
  if (
    new Set(bundle.entries.map(({ id }) => id)).size !== bundle.entries.length ||
    bundle.entries.some(
      ({ content }) => content.mimeType !== precompiledModuleMimeType && !isJavaScriptMimeType(content.mimeType)
    )
  )
    throw invalid()
}

function mergeDependencyBundles(
  existing: DependencyResourceBundle | undefined,
  incoming: DependencyResourceBundle
): DependencyResourceBundle {
  if (!existing) return incoming
  if (existing.version !== incoming.version) {
    throw new Error(
      `Incompatible dependency ${incoming.id}: installed ${existing.version}, requested ${incoming.version}.`
    )
  }
  const entries = [...existing.entries]
  const entriesById = new Map(existing.entries.filter(({ readonly }) => readonly).map((entry) => [entry.id, entry]))
  const entryIds = new Set(entries.map(({ id }) => id))
  for (const entry of incoming.entries) {
    const original = entriesById.get(entry.id)
    if (!entryIds.has(entry.id)) entries.push(entry)
    else if (entry.id.startsWith(dependencyChunkPrefix) && original && original.content.data !== entry.content.data) {
      throw new Error(`Conflicting shared dependency chunk: ${entry.id}`)
    }
  }
  const moduleAliases = mergeModuleAliasRecords([existing.moduleAliases, incoming.moduleAliases])
  return { ...existing, entries, moduleAliases }
}

function assertPluginDependencyRequirements(
  manifest: PluginManifest,
  dependencies: ReadonlyMap<string, DependencyResourceBundle>
): void {
  for (const [packageName, { version, modules }] of Object.entries(manifest.dependencyRequirements ?? {})) {
    const bundle = dependencies.get(`$:/dependencies/${packageName}`)
    if (bundle?.version !== version) {
      throw new Error(
        `Incompatible dependency ${packageName} for ${manifest.id}: expected ${version}, found ${bundle?.version ?? 'none'}.`
      )
    }
    for (const [alias, id] of Object.entries(modules)) {
      if (bundle.moduleAliases[alias] !== id)
        throw new Error(`Missing compatible dependency module ${alias} for ${manifest.id}.`)
    }
  }
}

function retainDependencyChunks(
  dependencies: Map<string, DependencyResourceBundle>,
  existing: readonly Resource[]
): void {
  const pool = dependencies.get(dependencyChunksBundleId)
  const chunks = new Map(pool?.entries.map((entry) => [entry.id, entry]))
  const modules = new Set(
    [...dependencies.values()]
      .filter(({ id }) => id !== dependencyChunksBundleId)
      .flatMap(({ entries }) => entries.map(({ id }) => id))
  )
  const reachable = new Set<string>()
  const visit = (resource: Resource) => {
    for (const { specifier } of iterateRuntimeModuleRequests(resource)) {
      if (!specifier.startsWith('$:/dependencies/') || modules.has(specifier) || reachable.has(specifier)) continue
      const chunk = chunks.get(specifier)
      if (!chunk) throw new Error(`Missing dependency resource ${specifier} (from ${resource.id}).`)
      reachable.add(specifier)
      visit(chunk)
    }
  }
  for (const bundle of dependencies.values()) {
    if (bundle !== pool) for (const entry of bundle.entries) visit(entry)
  }
  if (!pool) return
  const previous = new Set(existing.map(({ id }) => id))
  const entries = pool.entries.filter(({ id }) => previous.has(id) || reachable.has(id))
  if (entries.length) dependencies.set(pool.id, { ...pool, entries })
  else dependencies.delete(pool.id)
}
