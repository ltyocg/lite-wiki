/**
 * LiteWiki 的最小资源 Store。
 *
 * Store 直接管理 StoreItem[]：
 * - Resource 是单一资源；
 * - ResourceBundle 是只包含 Resource 的资源集；
 * - 同一个 ResourceId 的 readonly: false 记录覆盖 readonly: true 记录；
 * - ResourceBundle 不存在 shadow。
 */
import { isJavaScriptMimeType, iterateModuleRequests } from '@lite-wiki/runtime'
import { assertPluginId, assertPluginManifest, planPluginActivation, type PluginManifest } from './plugins/manifest.ts'

export interface ResourceBase {
  id: string
  /** 省略时等同于 false；只有 true 表示只读。 */
  readonly?: boolean
}
export interface ResourceContent {
  mimeType: string
  data: string
}

export interface ResourceFields {
  readonly [key: string]: unknown
}

export interface Resource extends ResourceBase {
  content: ResourceContent
  fields: ResourceFields
  createdAt?: string
  updatedAt?: string
}

export interface ResourceBundle extends ResourceBase {
  bundleType: string
  entries: readonly Resource[]
  /** 公开模块说明符到 Bundle 内 ResourceId 的映射。 */
  moduleAliases?: Readonly<Record<string, string>>
}

export interface CoreResourceBundle extends ResourceBundle {
  bundleType: 'core'
}

export interface PluginResourceBundle extends ResourceBundle {
  bundleType: 'plugin'
  title: string
  description?: string
  /** 是否由当前应用启用，不影响 Bundle 内模块的导入。 */
  enabled: boolean
  manifest: PluginManifest
}

export interface DependencyResourceBundle extends ResourceBundle {
  bundleType: 'dependency'
  title: string
  version: string
  /** 裸模块说明符到 Bundle 内 ResourceId 的映射。 */
  moduleAliases: Readonly<Record<string, string>>
}

export const dependencyChunksBundleId = '$:/dependencies'
export const dependencyChunkPrefix = `${dependencyChunksBundleId}/_chunks/`

export type StoreItem = Resource | ResourceBundle

export function createPluginResourcePath(pluginId: string, relativePath: string): string {
  assertPluginId(pluginId)
  const normalizedPath = relativePath.replaceAll('\\', '/').replace(/^\/+/, '')
  if (normalizedPath === '' || normalizedPath.includes('?') || normalizedPath.includes('#')) {
    throw new Error('Invalid plugin resource relative path: ' + relativePath)
  }

  const segments: string[] = []
  for (const segment of normalizedPath.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0) throw new Error('Invalid plugin resource relative path: ' + relativePath)
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  if (segments.length === 0) throw new Error('Invalid plugin resource relative path: ' + relativePath)
  return '$:/plugins/' + pluginId + '/' + segments.join('/')
}

export interface ResourceWrite {
  content: ResourceContent
  fields: ResourceFields
  createdAt?: string
  updatedAt?: string
}

export interface ResourceBundleWrite {
  bundleType: string
  entries: readonly Resource[]
  title?: string
  description?: string
  version?: string
  enabled?: boolean
  manifest?: PluginManifest
  moduleAliases?: Readonly<Record<string, string>>
}

export interface ResourceQuery {
  prefix?: string
  resourceType?: string
}

export interface ResourceChange {
  id: string
  previous?: Resource
  next?: Resource
}

export type ResourceListener = (event: { changes: readonly ResourceChange[]; bundleIds: readonly string[] }) => void

export interface ResourceSubscriptionOptions {
  signal?: AbortSignal
}

export interface StoreReader {
  get(id: string): Resource | ResourceBundle | null
  getResource(id: string): Resource | null
  getBundle(id: string): ResourceBundle | null
  listResources(query?: ResourceQuery): readonly Resource[]
  listBundles(): readonly ResourceBundle[]
  getResourceVersions(id: string): readonly Resource[]

  subscribe(listener: ResourceListener, options?: ResourceSubscriptionOptions): void
}

export interface StoreWriter {
  writeResource(id: string, write: ResourceWrite): Resource
  deleteResource(id: string): void
  writeBundle(id: string, write: ResourceBundleWrite): ResourceBundle
  addResourceToBundle(bundleId: string, resource: ResourceWrite & { id: string }): Resource
  removeResourceFromBundle(bundleId: string, resourceId: string): void
  deleteBundle(id: string): void
}

export interface StorePersistence {
  exportItems(): StoreItem[]
}

type ResourceLocation =
  | {
      container: 'store'
      index: number
      resource: Resource
    }
  | {
      bundleIndex: number
      container: 'bundle'
      entryIndex: number
      resource: Resource
    }

export class ResourceStore implements StoreReader, StoreWriter, StorePersistence {
  #items: StoreItem[]
  #revision = 0
  #listeners = new Set<ResourceListener>()

  /** 按 Core 资源契约解析原始快照，省略的 fields 视为空元数据。 */
  static fromSnapshot(snapshot: unknown): ResourceStore {
    if (!Array.isArray(snapshot)) throw new Error('Store items must be an array.')
    const items = snapshot.map((item: unknown): StoreItem => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error('Invalid Store item.')
      }
      if ('bundleType' in item) {
        const bundle = item as ResourceBundle
        if (!Array.isArray(bundle.entries))
          throw new Error(`Invalid ResourceBundle: ${typeof bundle.id === 'string' ? bundle.id : ''}`)
        return { ...bundle, entries: bundle.entries.map(parseSnapshotResource) }
      }
      return parseSnapshotResource(item)
    })
    return new ResourceStore(items)
  }

  constructor(items: readonly StoreItem[]) {
    this.#items = cloneStoreItems(items)
    assertStoreItems(this.#items)
  }

  /** 生效资源或 Bundle 变化时，在通知订阅者前递增。 */
  get revision(): number {
    return this.#revision
  }

  get(id: string): Resource | ResourceBundle | null {
    return this.getResource(id) ?? this.getBundle(id)
  }

  getResource(id: string): Resource | null {
    assertResourceId(id)
    const versions = this.#findResourceLocations(id)
    const writable = versions.find(({ resource }) => resource.readonly !== true)
    const readonly = versions.find(({ resource }) => resource.readonly === true)
    const selected = (writable ?? readonly)?.resource
    return selected ? structuredClone(selected) : null
  }

  getBundle(id: string): ResourceBundle | null {
    assertResourceId(id)
    const bundle = this.#findBundle(id)
    return bundle ? structuredClone(this.#resolveBundle(bundle)) : null
  }

  listResources(query?: ResourceQuery): readonly Resource[] {
    const resources = new Map<string, Resource>()
    for (const item of this.#items) {
      if (isResourceBundle(item)) {
        for (const entry of item.entries) this.#selectEffectiveResource(resources, entry)
        continue
      }
      this.#selectEffectiveResource(resources, item)
    }

    return [...resources.values()]
      .filter((resource) => matchesResourceQuery(resource, query))
      .toSorted((left, right) => left.id.localeCompare(right.id))
      .map((resource) => structuredClone(resource))
  }

  listBundles(): readonly ResourceBundle[] {
    return this.#items.filter(isResourceBundle).map((bundle) => structuredClone(this.#resolveBundle(bundle)))
  }

  getResourceVersions(id: string): readonly Resource[] {
    assertResourceId(id)
    return this.#findResourceLocations(id)
      .map(({ resource }) => resource)
      .toSorted((left, right) => Number(right.readonly === true) - Number(left.readonly === true))
      .map((resource) => structuredClone(resource))
  }

  subscribe(listener: ResourceListener, { signal }: ResourceSubscriptionOptions = {}): void {
    if (signal?.aborted) return
    const subscription: ResourceListener = (event) => listener(event)
    this.#listeners.add(subscription)
    signal?.addEventListener('abort', () => this.#listeners.delete(subscription), { once: true })
  }

  writeResource(id: string, write: ResourceWrite): Resource {
    assertResourceId(id)
    assertResourceWrite(write)

    if (this.#findBundle(id)) {
      throw new Error('Resource id is occupied by a ResourceBundle: ' + id)
    }

    const locations = this.#findResourceLocations(id)
    const writable = locations.find(({ resource }) => resource.readonly !== true)
    const next = createWrittenResource(id, write, writable?.resource ?? null)

    if (writable) {
      const nextItems = cloneStoreItems(this.#items)
      replaceResourceAtLocation(nextItems, writable, next)
      this.#commit(nextItems)
      return structuredClone(next)
    }

    const nextItems = cloneStoreItems(this.#items)
    nextItems.push(next)
    this.#commit(nextItems)
    return structuredClone(next)
  }

  deleteResource(id: string): void {
    assertResourceId(id)
    const locations = this.#findResourceLocations(id)
    const writable = locations.find(({ resource }) => resource.readonly !== true)
    if (!writable) {
      if (locations.length > 0) throw new Error('Readonly Resource cannot be deleted directly: ' + id)
      return
    }

    const nextItems = cloneStoreItems(this.#items)
    removeResourceAtLocation(nextItems, writable)
    this.#commit(nextItems)
  }

  writeBundle(id: string, write: ResourceBundleWrite): ResourceBundle {
    assertResourceId(id)
    assertResourceBundleWrite(write)

    if (this.#findResourceLocations(id).length > 0) {
      throw new Error('Resource id is occupied by a Resource: ' + id)
    }

    const existing = this.#findBundleLocation(id)
    if (existing && existing.bundle.readonly) {
      throw new Error('Readonly ResourceBundle cannot be modified or shadowed: ' + id)
    }
    const nextBundle = structuredClone(projectBundleWrite(id, write))
    const nextItems = cloneStoreItems(this.#items)
    if (existing) nextItems[existing.index] = nextBundle
    else nextItems.push(nextBundle)
    this.#commit(nextItems)
    return structuredClone(this.#resolveBundle(nextBundle))
  }

  addResourceToBundle(bundleId: string, resource: ResourceWrite & { id: string }): Resource {
    assertResourceId(bundleId)
    assertResourceId(resource.id)
    assertResourceWrite(resource)

    const bundleLocation = this.#findBundleLocation(bundleId)
    if (!bundleLocation) throw new Error('ResourceBundle not found: ' + bundleId)
    if (bundleLocation.bundle.readonly) throw new Error('Readonly ResourceBundle cannot be modified: ' + bundleId)
    if (this.#findBundle(resource.id)) {
      throw new Error('Resource id is occupied by a ResourceBundle: ' + resource.id)
    }
    if (this.#findResourceLocations(resource.id).some(({ resource: item }) => item.readonly !== true)) {
      throw new Error('Writable Resource already exists: ' + resource.id)
    }

    const nextResource = createWrittenResource(resource.id, resource, null)
    const nextItems = cloneStoreItems(this.#items)
    const nextBundle = nextItems[bundleLocation.index]
    if (!isResourceBundle(nextBundle)) throw new Error('ResourceBundle state changed during write.')
    nextBundle.entries = [...nextBundle.entries, nextResource]
    this.#commit(nextItems)
    return structuredClone(nextResource)
  }

  removeResourceFromBundle(bundleId: string, resourceId: string): void {
    assertResourceId(bundleId)
    assertResourceId(resourceId)

    const bundleLocation = this.#findBundleLocation(bundleId)
    if (!bundleLocation) throw new Error('ResourceBundle not found: ' + bundleId)
    if (bundleLocation.bundle.readonly) throw new Error('Readonly ResourceBundle cannot be modified: ' + bundleId)

    const nextItems = cloneStoreItems(this.#items)
    const nextBundle = nextItems[bundleLocation.index]
    if (!isResourceBundle(nextBundle)) throw new Error('ResourceBundle state changed during write.')
    const nextEntries = nextBundle.entries.filter((entry) => entry.id !== resourceId)
    if (nextEntries.length === nextBundle.entries.length) {
      throw new Error('Resource is not a member of ResourceBundle: ' + resourceId)
    }
    nextBundle.entries = nextEntries
    this.#commit(nextItems)
  }

  deleteBundle(id: string): void {
    assertResourceId(id)
    const location = this.#findBundleLocation(id)
    if (!location) return
    if (location.bundle.readonly) throw new Error('Readonly ResourceBundle cannot be deleted: ' + id)
    if (location.bundle.entries.length > 0) {
      throw new Error('Only empty ResourceBundle can be deleted: ' + id)
    }

    const nextItems = cloneStoreItems(this.#items)
    nextItems.splice(location.index, 1)
    this.#commit(nextItems)
  }

  /** 原子安装独立构建输出的 resource-bundles.json；已安装的共享依赖不被替换。 */
  installPlugin(snapshot: unknown, { enabled }: { enabled?: boolean } = {}): PluginResourceBundle {
    const incoming = ResourceStore.fromSnapshot(snapshot).exportItems()
    const plugins = incoming.filter((item) => isResourceBundle(item) && isPluginResourceBundle(item))
    if (
      plugins.length !== 1 ||
      incoming.some((item) => !isResourceBundle(item) || !['plugin', 'dependency'].includes(item.bundleType))
    ) {
      throw new Error('A plugin archive must contain one Plugin Bundle and only its dependency Bundles.')
    }
    const plugin = plugins[0]
    plugin.enabled = enabled ?? plugin.enabled
    if (this.#findBundle(plugin.id)) throw new Error('Plugin is already installed: ' + plugin.manifest.id)

    const nextItems = cloneStoreItems(this.#items)
    const installed = nextItems.filter((item) => isResourceBundle(item) && isPluginResourceBundle(item))
    const candidatePlugins = [...installed, plugin]
    planPluginActivation(
      candidatePlugins.map(({ manifest }) => manifest),
      [plugin.manifest.id]
    )
    if (plugin.enabled)
      planPluginActivation(candidatePlugins.filter(({ enabled }) => enabled).map(({ manifest }) => manifest))

    const installedDependencies = nextItems.filter(isDependencyBundle)
    const dependencies = new Map(installedDependencies.map((bundle) => [bundle.id, bundle]))
    for (const bundle of incoming.filter(isDependencyBundle)) {
      assertInstallableDependency(bundle)
      dependencies.set(bundle.id, mergeDependencyBundles(dependencies.get(bundle.id), bundle))
    }
    assertPluginDependencyRequirements(plugin.manifest, dependencies)
    // 已复用的入口可能连接的是旧构建的私有块。不留下只被本次丢弃入口引用的块。
    retainDependencyChunks(dependencies, this.#findBundle(dependencyChunksBundleId)?.entries ?? [])
    const installedIds = new Set(installedDependencies.map(({ id }) => id))
    const items = nextItems.flatMap((item): StoreItem[] => {
      if (!isDependencyBundle(item)) return [item]
      const bundle = dependencies.get(item.id)
      return bundle ? [bundle] : []
    })
    items.push(...[...dependencies.values()].filter(({ id }) => !installedIds.has(id)), plugin)
    assertModuleAliases(items)
    this.#commit(items)
    return structuredClone(plugin)
  }

  /** 删除插件拥有的资源和覆盖项；共享依赖仍归依赖 Bundle 所有。 */
  removePlugin(pluginId: string): void {
    assertPluginId(pluginId)
    const bundleId = `$:/plugins/${pluginId}`
    const target = this.#findBundle(bundleId)
    if (!target) return
    if (!isPluginResourceBundle(target)) throw new Error('Not a Plugin Bundle: ' + bundleId)
    for (const item of this.#items) {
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
    const nextItems = cloneStoreItems(this.#items).filter(({ id }) => id !== bundleId && !owns(id))
    for (const item of nextItems.filter(isResourceBundle)) {
      if (!item.entries.some(({ id }) => owns(id))) continue
      item.entries = item.entries.filter(({ id }) => !owns(id))
      if (item.moduleAliases)
        item.moduleAliases = Object.fromEntries(Object.entries(item.moduleAliases).filter(([, id]) => !owns(id)))
    }
    this.#commit(nextItems)
  }

  exportItems(): StoreItem[] {
    return cloneStoreItems(this.#items)
  }

  #findBundle(id: string): ResourceBundle | null {
    return this.#findBundleLocation(id)?.bundle ?? null
  }

  #findBundleLocation(id: string): { bundle: ResourceBundle; index: number } | null {
    const index = this.#items.findIndex((item) => isResourceBundle(item) && item.id === id)
    const item = index >= 0 ? this.#items[index] : undefined
    return item && isResourceBundle(item) ? { bundle: item, index } : null
  }

  #findResourceLocations(id: string): ResourceLocation[] {
    const locations: ResourceLocation[] = []
    for (const [index, item] of this.#items.entries()) {
      if (isResourceBundle(item)) {
        for (const [entryIndex, resource] of item.entries.entries()) {
          if (resource.id === id) locations.push({ bundleIndex: index, container: 'bundle', entryIndex, resource })
        }
      } else if (item.id === id) {
        locations.push({ container: 'store', index, resource: item })
      }
    }
    return locations
  }

  #resolveBundle(bundle: ResourceBundle): ResourceBundle {
    const resolved = structuredClone({ ...bundle, entries: [] as Resource[] })
    resolved.entries = bundle.entries.map((entry) => this.getResource(entry.id) ?? structuredClone(entry))
    return resolved
  }

  #selectEffectiveResource(resources: Map<string, Resource>, resource: Resource): void {
    const existing = resources.get(resource.id)
    if (!existing || (existing.readonly === true && resource.readonly !== true)) resources.set(resource.id, resource)
  }

  #commit(nextItems: StoreItem[]): void {
    assertStoreItems(nextItems)
    const previous = new Map(this.listResources().map((resource) => [resource.id, resource]))
    const previousBundles = new Map(this.listBundles().map((bundle) => [bundle.id, JSON.stringify(bundle)]))
    this.#items = nextItems
    const next = new Map(this.listResources().map((resource) => [resource.id, resource]))
    const nextBundles = new Map(this.listBundles().map((bundle) => [bundle.id, JSON.stringify(bundle)]))
    const bundleIds = [...new Set([...previousBundles.keys(), ...nextBundles.keys()])].filter(
      (id) => previousBundles.get(id) !== nextBundles.get(id)
    )
    this.#emitEffectiveChanges(previous, next, bundleIds)
  }

  #emitEffectiveChanges(
    previous: Map<string, Resource>,
    next: Map<string, Resource>,
    bundleIds: readonly string[]
  ): void {
    const ids = new Set([...previous.keys(), ...next.keys()])
    const changes: ResourceChange[] = []
    for (const id of ids) {
      const before = previous.get(id)
      const after = next.get(id)
      if (!before && after) changes.push({ id, next: structuredClone(after) })
      else if (before && !after) changes.push({ id, previous: structuredClone(before) })
      else if (before && after && !sameResource(before, after)) {
        changes.push({ id, next: structuredClone(after), previous: structuredClone(before) })
      }
    }
    if (changes.length === 0 && bundleIds.length === 0) return

    this.#revision += 1
    for (const listener of this.#listeners) listener({ changes, bundleIds })
  }
}

export type ResourceBundleResolver = (resource: Resource) => ResourceBundle | null

export function createResourceBundleSnapshot(
  resources: readonly Resource[],
  resolveBundle: ResourceBundleResolver
): StoreItem[] {
  const looseResources: Resource[] = []
  const bundles = new Map<string, ResourceBundle>()

  for (const resource of resources) {
    assertResource(resource)
    const selection = resolveBundle(resource)
    if (!selection) {
      looseResources.push(structuredClone(resource))
      continue
    }

    const existing = bundles.get(selection.id)
    if (existing) {
      if (bundleMetadataKey(existing) !== bundleMetadataKey(selection))
        throw new Error('ResourceBundle metadata conflict: ' + selection.id)
      if (selection.moduleAliases) {
        for (const [moduleAlias, resourceId] of Object.entries(selection.moduleAliases)) {
          if (
            Object.hasOwn(existing.moduleAliases ?? {}, moduleAlias) &&
            existing.moduleAliases?.[moduleAlias] !== resourceId
          )
            throw new Error('Module alias conflict: ' + moduleAlias)
        }
        existing.moduleAliases = {
          ...existing.moduleAliases,
          ...selection.moduleAliases
        }
      }
      existing.entries = [...existing.entries, structuredClone(resource)]
      continue
    }
    bundles.set(selection.id, { ...structuredClone(selection), entries: [structuredClone(resource)] })
  }
  return [...looseResources, ...bundles.values()].map((item) => structuredClone(item))
}

export function flattenStoreItems(items: readonly StoreItem[]): Resource[] {
  assertStoreItems(items)
  return items.flatMap((item) =>
    isResourceBundle(item) ? item.entries.map((resource) => structuredClone(resource)) : [structuredClone(item)]
  )
}

export function isResourceBundle(item: StoreItem): item is ResourceBundle {
  return Boolean(item && typeof item === 'object' && 'bundleType' in item)
}

export function isPluginResourceBundle(bundle: ResourceBundle): bundle is PluginResourceBundle {
  return bundle.bundleType === 'plugin'
}

function isDependencyBundle(item: StoreItem): item is DependencyResourceBundle {
  return isResourceBundle(item) && item.bundleType === 'dependency'
}

function assertInstallableDependency(bundle: DependencyResourceBundle): void {
  const invalid = () => new Error('Invalid dependency archive Bundle: ' + bundle.id)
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
    bundle.entries.some(({ content }) => !isJavaScriptMimeType(content.mimeType))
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
      throw new Error('Conflicting shared dependency chunk: ' + entry.id)
    }
  }
  assertModuleAliases([existing, incoming])
  return { ...existing, entries, moduleAliases: { ...existing.moduleAliases, ...incoming.moduleAliases } }
}

function assertModuleAliases(items: readonly StoreItem[]): void {
  const aliases = new Map<string, string>()
  for (const { moduleAliases } of items.filter(isResourceBundle)) {
    for (const [alias, id] of Object.entries(moduleAliases ?? {})) {
      if (aliases.has(alias) && aliases.get(alias) !== id) throw new Error('Module alias conflict: ' + alias)
      aliases.set(alias, id)
    }
  }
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
    for (const { specifier } of iterateModuleRequests(resource.content.data)) {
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

function assertResourceId(id: string) {
  if (typeof id !== 'string' || id.length === 0 || /[\r\n\0]/.test(id)) throw new Error(`Invalid Resource id: ${id}`)
}

function assertStoreItems(items: readonly StoreItem[]): void {
  if (!Array.isArray(items)) throw new Error('Store items must be an array.')

  const bundleIds = new Set<string>()
  const resourceVersions = new Map<string, { readonly: number; writable: number }>()
  const allResources: Resource[] = []
  for (const item of items) {
    if (isResourceBundle(item)) {
      assertResourceBundle(item)
      if (bundleIds.has(item.id)) throw new Error('Duplicate ResourceBundle id: ' + item.id)
      bundleIds.add(item.id)
      allResources.push(...item.entries)
      continue
    }
    assertResource(item)
    allResources.push(item)
  }

  for (const item of allResources) {
    const versions = resourceVersions.get(item.id) ?? { readonly: 0, writable: 0 }
    if (item.readonly) versions.readonly += 1
    else versions.writable += 1
    if (versions.readonly > 1 || versions.writable > 1) {
      throw new Error('Duplicate Resource version: ' + item.id)
    }
    resourceVersions.set(item.id, versions)
  }

  for (const item of items) {
    if (isResourceBundle(item)) {
      for (const entry of item.entries) {
        if (bundleIds.has(entry.id)) throw new Error('Resource id is occupied by a ResourceBundle: ' + entry.id)
      }
    } else if (bundleIds.has(item.id)) {
      throw new Error('Resource id is occupied by a ResourceBundle: ' + item.id)
    }
  }
}

function assertResource(resource: Resource): void {
  if (
    !resource ||
    typeof resource !== 'object' ||
    typeof resource.id !== 'string' ||
    resource.id.length === 0 ||
    /[\r\n\0]/.test(resource.id) ||
    !resource.content ||
    typeof resource.content !== 'object' ||
    Array.isArray(resource.content) ||
    typeof resource.content.mimeType !== 'string' ||
    typeof resource.content.data !== 'string' ||
    !resource.fields ||
    typeof resource.fields !== 'object' ||
    Array.isArray(resource.fields) ||
    (resource.readonly !== undefined && typeof resource.readonly !== 'boolean')
  ) {
    throw new Error(`Invalid Resource: ${resource?.id ?? ''}`)
  }
}

function parseSnapshotResource(value: unknown): Resource {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Resource.')
  if ('bundleType' in value) throw new Error('ResourceBundle entries cannot be nested.')
  const resource = value as Resource
  return { ...resource, fields: resource.fields === undefined ? {} : resource.fields }
}

function assertResourceBundle(bundle: ResourceBundle): void {
  if (
    !bundle ||
    typeof bundle !== 'object' ||
    typeof bundle.id !== 'string' ||
    bundle.id.length === 0 ||
    /[\r\n\0]/.test(bundle.id) ||
    typeof bundle.bundleType !== 'string' ||
    bundle.bundleType.trim() === '' ||
    (bundle.readonly !== undefined && typeof bundle.readonly !== 'boolean') ||
    !Array.isArray(bundle.entries)
  )
    throw new Error(`Invalid ResourceBundle: ${typeof bundle?.id === 'string' ? bundle.id : ''}`)

  const entryIds = new Set<string>()
  for (const entry of bundle.entries) {
    if (isResourceBundle(entry)) throw new Error('ResourceBundle entries cannot be nested.')
    assertResource(entry)
    const key = `${entry.id}\u0000${entry.readonly === true}`
    if (entryIds.has(key)) throw new Error('Duplicate Resource entry: ' + entry.id)
    entryIds.add(key)
  }

  if (bundle.moduleAliases !== undefined) {
    if (!bundle.moduleAliases || typeof bundle.moduleAliases !== 'object' || Array.isArray(bundle.moduleAliases)) {
      throw new Error('ResourceBundle moduleAliases are invalid: ' + bundle.id)
    }
    const ids = new Set(bundle.entries.map((entry) => entry.id))
    for (const [moduleAlias, resourceId] of Object.entries(bundle.moduleAliases)) {
      if (!moduleAlias.trim() || typeof resourceId !== 'string' || !resourceId.trim()) {
        throw new Error('Invalid module alias: ' + moduleAlias)
      }
      if (!ids.has(resourceId)) throw new Error('Module alias points outside the Bundle: ' + resourceId)
    }
  }

  if (bundle.bundleType === 'plugin') {
    const pluginBundle = bundle as PluginResourceBundle
    if (typeof pluginBundle.enabled !== 'boolean')
      throw new Error('Plugin ResourceBundle enabled must be a boolean: ' + bundle.id)
    if (typeof pluginBundle.title !== 'string' || pluginBundle.title.trim() === '') {
      throw new Error('Plugin ResourceBundle title must be a non-empty string: ' + bundle.id)
    }
    assertPluginId(pluginBundle.title)
    const entryPaths = bundle.entries.filter(
      (entry) =>
        entry.id === '$:/plugins/' + pluginBundle.title + '/index.js' ||
        entry.id === '$:/plugins/' + pluginBundle.title + '/index.ts' ||
        entry.id === '$:/plugins/' + pluginBundle.title + '/index.tsx'
    )
    if (entryPaths.length !== 1)
      throw new Error(
        'Plugin ResourceBundle must contain exactly one index.js, index.ts or index.tsx entry: ' + bundle.id
      )
    assertPluginManifest(pluginBundle.manifest)
    if (
      pluginBundle.manifest.id !== pluginBundle.title ||
      (bundle.id !== 'bundle-write' && bundle.id !== '$:/plugins/' + pluginBundle.manifest.id)
    ) {
      throw new Error('Plugin Bundle identity does not match Manifest: ' + bundle.id)
    }
    if (entryPaths[0].id !== pluginBundle.manifest.entry)
      throw new Error('Plugin Manifest entry mismatch: ' + bundle.id)
    if (bundle.entries.some(({ id }) => !id.startsWith(`$:/plugins/${pluginBundle.manifest.id}/`))) {
      throw new Error('Plugin Bundle contains a resource outside its namespace: ' + bundle.id)
    }
    const ids = new Set(bundle.entries.map((entry) => entry.id))
    for (const path of [pluginBundle.manifest.html, pluginBundle.manifest.contentModules]) {
      if (path && !ids.has(path)) throw new Error('Plugin Manifest resource is missing: ' + path)
    }
  }

  if (bundle.bundleType === 'dependency') {
    const dependencyBundle = bundle as DependencyResourceBundle
    if (typeof dependencyBundle.title !== 'string' || dependencyBundle.title.trim() === '') {
      throw new Error('Dependency ResourceBundle title must be a non-empty string: ' + bundle.id)
    }
    if (typeof dependencyBundle.version !== 'string' || dependencyBundle.version.trim() === '') {
      throw new Error('Dependency ResourceBundle version must be a non-empty string: ' + bundle.id)
    }
    if (
      !dependencyBundle.moduleAliases ||
      typeof dependencyBundle.moduleAliases !== 'object' ||
      Array.isArray(dependencyBundle.moduleAliases)
    )
      throw new Error('Dependency ResourceBundle moduleAliases are missing: ' + bundle.id)
  }
}

function assertResourceWrite(write: ResourceWrite): void {
  if (!write || typeof write !== 'object') throw new Error('Invalid Resource write.')
  assertResource({
    id: 'write',
    content: write.content,
    fields: write.fields
  })
}

function assertResourceBundleWrite(write: ResourceBundleWrite): void {
  if (!write || typeof write !== 'object') throw new Error('Invalid ResourceBundle write.')
  assertResourceBundle(projectBundleWrite('bundle-write', write))
}

/** 校验和写入使用同一字段投影；写入端再复制，隔离调用方持有的数据。 */
function projectBundleWrite(id: string, write: ResourceBundleWrite): ResourceBundle {
  const bundle: ResourceBundle = {
    id,
    bundleType: write.bundleType,
    entries: write.entries
  }
  for (const key of ['title', 'description', 'version', 'enabled', 'manifest', 'moduleAliases'] as const) {
    const value = write[key]
    if (value !== undefined) Object.assign(bundle, { [key]: value })
  }
  return bundle
}

function createWrittenResource(id: string, write: ResourceWrite, previous: Resource | null): Resource {
  const now = new Date().toISOString()
  return {
    id,
    content: structuredClone(write.content),
    fields: structuredClone(write.fields),
    createdAt: write.createdAt ?? previous?.createdAt ?? now,
    updatedAt: write.updatedAt ?? now
  }
}

function replaceResourceAtLocation(items: StoreItem[], location: ResourceLocation, next: Resource): void {
  if (location.container === 'store') {
    items[location.index] = next
    return
  }
  const bundle = items[location.bundleIndex]
  if (!isResourceBundle(bundle)) throw new Error('ResourceBundle state changed during write.')
  bundle.entries = bundle.entries.map((entry, index) => (index === location.entryIndex ? next : entry))
}

function removeResourceAtLocation(items: StoreItem[], location: ResourceLocation): void {
  if (location.container === 'store') {
    items.splice(location.index, 1)
    return
  }
  const bundle = items[location.bundleIndex]
  if (!isResourceBundle(bundle)) throw new Error('ResourceBundle state changed during write.')
  bundle.entries = bundle.entries.filter((_entry, index) => index !== location.entryIndex)
}

function sameResource(left: Resource, right: Resource): boolean {
  return (
    left.id === right.id &&
    (left.readonly === true ? right.readonly === true : right.readonly !== true) &&
    left.content.mimeType === right.content.mimeType &&
    left.content.data === right.content.data &&
    JSON.stringify(left.fields) === JSON.stringify(right.fields) &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt
  )
}

function matchesResourceQuery(resource: Resource, query?: ResourceQuery): boolean {
  if (!query) return true
  if (query.prefix && !resource.id.startsWith(query.prefix)) return false
  if (query.resourceType && resource.fields.resourceType !== query.resourceType) return false
  return true
}

function cloneStoreItems(items: readonly StoreItem[]): StoreItem[] {
  return items.map((item) => structuredClone(item))
}

function bundleMetadataKey(bundle: ResourceBundle): string {
  const {
    entries: _entries,
    moduleAliases: _moduleAliases,
    ...metadata
  } = bundle as ResourceBundle & {
    moduleAliases?: Readonly<Record<string, string>>
  }
  return JSON.stringify(metadata)
}
