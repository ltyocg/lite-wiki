/**
 * LiteWiki 的最小资源 Store。
 *
 * Store 直接管理 StoreItem[]：
 * - Resource 是单一资源；
 * - ResourceBundle 是只包含 Resource 的资源集；
 * - 同一个 ResourceId 的 readonly: false 记录覆盖 readonly: true 记录；
 * - ResourceBundle 不存在 shadow。
 */
import { assertPluginId, assertPluginManifest, type PluginManifest } from './plugins.ts'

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
  version: string
  manifest: PluginManifest
}

export interface DependencyResourceBundle extends ResourceBundle {
  bundleType: 'dependency'
  title: string
  version: string
  /** 裸模块说明符到 Bundle 内 ResourceId 的映射。 */
  moduleAliases: Readonly<Record<string, string>>
}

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
  manifest?: PluginManifest
  moduleAliases?: Readonly<Record<string, string>>
}

export interface ResourceQuery {
  ids?: readonly string[]
  mimeType?: string
  prefix?: string
  resourceType?: string
}

export type ResourceChangeType = 'create' | 'delete' | 'update' | 'reveal'

export interface ResourceChange {
  id: string
  previous?: Resource
  next?: Resource
  type: ResourceChangeType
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
  subscribe(query: ResourceQuery, listener: ResourceListener, options?: ResourceSubscriptionOptions): void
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
  #listeners = new Set<{
    listener: ResourceListener
    query: ResourceQuery
    signal?: AbortSignal
  }>()

  /** 按 Core 资源契约解析原始快照，省略的 fields 视为空元数据。 */
  static fromSnapshot(snapshot: unknown): ResourceStore {
    if (!Array.isArray(snapshot)) throw new Error('Store items must be an array.')
    const items = snapshot.map((item: unknown): StoreItem => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error('Invalid Store item.')
      }
      if ('bundleType' in item) {
        const bundle = item as ResourceBundle
        if (!Array.isArray(bundle.entries)) throw new Error('Invalid ResourceBundle: ' + String(bundle.id ?? ''))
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

  get(id: string): Resource | ResourceBundle | null {
    return this.getResource(id) ?? this.getBundle(id)
  }

  getResource(id: string): Resource | null {
    assertResourceId(id)
    const versions = this.#findResourceLocations(id)
    const writable = versions.find(({ resource }) => resource.readonly !== true)
    const readonly = versions.find(({ resource }) => resource.readonly === true)
    const selected = (writable ?? readonly)?.resource
    return selected ? cloneResource(selected) : null
  }

  getBundle(id: string): ResourceBundle | null {
    assertResourceId(id)
    const bundle = this.#findBundle(id)
    return bundle ? cloneBundle(this.#resolveBundle(bundle)) : null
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
      .map(cloneResource)
  }

  listBundles(): readonly ResourceBundle[] {
    return this.#items.filter(isResourceBundle).map((bundle) => cloneBundle(this.#resolveBundle(bundle)))
  }

  getResourceVersions(id: string): readonly Resource[] {
    assertResourceId(id)
    return this.#findResourceLocations(id)
      .map(({ resource }) => resource)
      .toSorted((left, right) => Number(right.readonly === true) - Number(left.readonly === true))
      .map(cloneResource)
  }

  subscribe(query: ResourceQuery, listener: ResourceListener, options?: ResourceSubscriptionOptions): void {
    const subscription = { listener, query, signal: options?.signal }
    this.#listeners.add(subscription)
    options?.signal?.addEventListener(
      'abort',
      () => {
        this.#listeners.delete(subscription)
      },
      { once: true }
    )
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
      return cloneResource(next)
    }

    const nextItems = cloneStoreItems(this.#items)
    nextItems.push(next)
    this.#commit(nextItems)
    return cloneResource(next)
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

    const nextBundle: ResourceBundle = {
      id,
      bundleType: write.bundleType,
      entries: write.entries.map(cloneResource),
      ...(write.title !== undefined ? { title: write.title } : {}),
      ...(write.description !== undefined ? { description: write.description } : {}),
      ...(write.version !== undefined ? { version: write.version } : {}),
      ...(write.manifest !== undefined ? { manifest: structuredClone(write.manifest) } : {}),
      ...(write.moduleAliases !== undefined ? { moduleAliases: structuredClone(write.moduleAliases) } : {})
    }

    const nextItems = cloneStoreItems(this.#items)
    if (existing) nextItems[existing.index] = nextBundle
    else nextItems.push(nextBundle)
    this.#commit(nextItems)
    return cloneBundle(this.#resolveBundle(nextBundle))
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
    return cloneResource(nextResource)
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
    return {
      ...cloneBundle(bundle),
      entries: bundle.entries.map((entry) => this.getResource(entry.id) ?? cloneResource(entry))
    }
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
      (id) => previousBundles.get(id) !== nextBundles.get(id),
    )
    this.#emitEffectiveChanges(previous, next, bundleIds)
  }

  #emitEffectiveChanges(
    previous: Map<string, Resource>,
    next: Map<string, Resource>,
    bundleIds: readonly string[],
  ): void {
    const ids = new Set([...previous.keys(), ...next.keys()])
    const changes: ResourceChange[] = []
    for (const id of ids) {
      const before = previous.get(id)
      const after = next.get(id)
      if (!before && after) changes.push({ id, next: cloneResource(after), type: 'create' })
      else if (before && !after) changes.push({ id, previous: cloneResource(before), type: 'delete' })
      else if (before && after && !sameResource(before, after)) {
        changes.push({
          id,
          next: cloneResource(after),
          previous: cloneResource(before),
          type: before.readonly !== true && after.readonly === true ? 'reveal' : 'update'
        })
      }
    }
    if (changes.length === 0 && bundleIds.length === 0) return

    for (const subscription of this.#listeners) {
      const matched = changes.filter((change) => {
        return (
          (change.previous ? matchesResourceQuery(change.previous, subscription.query) : false) ||
          (change.next ? matchesResourceQuery(change.next, subscription.query) : false)
        )
      })
      if (matched.length > 0 || (bundleIds.length > 0 && Object.keys(subscription.query).length === 0)) {
        subscription.listener({ changes: matched, bundleIds })
      }
    }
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
      looseResources.push(cloneResource(resource))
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
          ...selection.moduleAliases,
        }
      }
      existing.entries = [...existing.entries, cloneResource(resource)]
      continue
    }

    bundles.set(selection.id, {
      ...cloneBundle(selection),
      entries: [cloneResource(resource)]
    })
  }

  return [...looseResources, ...bundles.values()].map(cloneStoreItem)
}

export function flattenStoreItems(items: readonly StoreItem[]): Resource[] {
  assertStoreItems(items)
  return items.flatMap((item) => (isResourceBundle(item) ? item.entries.map(cloneResource) : [cloneResource(item)]))
}

export function isResourceBundle(item: StoreItem): item is ResourceBundle {
  return Boolean(item && typeof item === 'object' && 'bundleType' in item)
}

export function isPluginResourceBundle(bundle: ResourceBundle): bundle is PluginResourceBundle {
  return bundle.bundleType === 'plugin'
}

export function isDependencyResourceBundle(bundle: ResourceBundle): bundle is DependencyResourceBundle {
  return bundle.bundleType === 'dependency'
}

function assertResourceId(id: string): void {
  if (typeof id !== 'string' || id.length === 0 || /[\r\n\0]/.test(id)) {
    throw new Error('Invalid Resource id: ' + String(id))
  }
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
    throw new Error('Invalid Resource: ' + String(resource?.id ?? ''))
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
  ) {
    throw new Error('Invalid ResourceBundle: ' + String(bundle?.id ?? ''))
  }

  const entryIds = new Set<string>()
  for (const entry of bundle.entries) {
    if (isResourceBundle(entry)) throw new Error('ResourceBundle entries cannot be nested.')
    assertResource(entry)
    const key = entry.id + '\u0000' + String(entry.readonly === true)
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
    if (typeof pluginBundle.title !== 'string' || pluginBundle.title.trim() === '') {
      throw new Error('Plugin ResourceBundle title must be a non-empty string: ' + bundle.id)
    }
    if (typeof pluginBundle.version !== 'string' || pluginBundle.version.trim() === '') {
      throw new Error('Plugin ResourceBundle version must be a non-empty string: ' + bundle.id)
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
        'Plugin ResourceBundle must contain exactly one index.js, index.ts or index.tsx entry: ' + bundle.id,
      )
    assertPluginManifest(pluginBundle.manifest)
    if (
      pluginBundle.manifest.id !== pluginBundle.title ||
      pluginBundle.manifest.version !== pluginBundle.version ||
      (bundle.id !== 'bundle-write' && bundle.id !== '$:/plugins/' + pluginBundle.manifest.id)
    ) {
      throw new Error('Plugin Bundle identity does not match Manifest: ' + bundle.id)
    }
    if (entryPaths[0].id !== pluginBundle.manifest.entry)
      throw new Error('Plugin Manifest entry mismatch: ' + bundle.id)
    const ids = new Set(bundle.entries.map((entry) => entry.id))
    for (const path of [
      pluginBundle.manifest.html,
      ...pluginBundle.manifest.assets.map((asset) => asset.path),
      ...pluginBundle.manifest.workers.flatMap((worker) => [
        worker.entry,
        ...(worker.bootstrap ?? []),
        ...(worker.modules ?? []),
      ]),
    ]) {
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
  assertResourceBundle({
    id: 'bundle-write',
    bundleType: write.bundleType,
    entries: write.entries,
    ...(write.title !== undefined ? { title: write.title } : {}),
    ...(write.description !== undefined ? { description: write.description } : {}),
    ...(write.version !== undefined ? { version: write.version } : {}),
    ...(write.manifest !== undefined ? { manifest: write.manifest } : {}),
    ...(write.moduleAliases !== undefined ? { moduleAliases: write.moduleAliases } : {})
  })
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
  if (query.ids && !query.ids.includes(resource.id)) return false
  if (query.mimeType && query.mimeType !== resource.content.mimeType) return false
  if (query.prefix && !resource.id.startsWith(query.prefix)) return false
  if (query.resourceType && resource.fields.resourceType !== query.resourceType) return false
  return true
}

function cloneStoreItem(item: StoreItem): StoreItem {
  return isResourceBundle(item) ? cloneBundle(item) : cloneResource(item)
}

function cloneStoreItems(items: readonly StoreItem[]): StoreItem[] {
  return items.map(cloneStoreItem)
}

function cloneResource(resource: Resource): Resource {
  return structuredClone(resource)
}

function cloneBundle(bundle: ResourceBundle): ResourceBundle {
  return structuredClone(bundle)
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
