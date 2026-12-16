/**
 * LiteWiki 的最小资源 Store。
 *
 * Store 直接管理 StoreItem[]：
 * - Resource 是单一资源；
 * - ResourceBundle 是只包含 Resource 的资源集；
 * - 同一个 ResourceId 的 readonly: false 记录覆盖 readonly: true 记录；
 * - ResourceBundle 不存在 shadow。
 */
import { mergeModuleAliasRecords } from '@lite-wiki/runtime'
import { assertPluginId, assertPluginManifest, type PluginManifest } from './plugin-manifest.ts'
import { registerInternalStore } from './store-internal.ts'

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
  const throwInvalidPath = (): never => {
    throw new Error(`Invalid plugin resource relative path: ${relativePath}`)
  }
  if (normalizedPath === '' || normalizedPath.includes('?') || normalizedPath.includes('#')) throwInvalidPath()
  const segments: string[] = []
  for (const segment of normalizedPath.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0) throwInvalidPath()
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  if (segments.length === 0) throwInvalidPath()
  return `$:/plugins/${pluginId}/${segments.join('/')}`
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

export type StoreChange =
  | { type: 'write-resource'; id: string; write: ResourceWrite }
  | { type: 'delete-resource'; id: string }
  | { type: 'write-bundle'; id: string; write: ResourceBundleWrite }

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
  applyChanges(changes: readonly StoreChange[]): void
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

interface ResourceLocation {
  resource: Resource
  bundle?: ResourceBundle
}

interface ResourceVersions {
  readonly?: ResourceLocation
  writable?: ResourceLocation
}

interface BundleLocation {
  bundle: ResourceBundle
  index: number
}

interface StoreIndex {
  bundles: Map<string, BundleLocation>
  resources: Map<string, ResourceVersions>
}

export class ResourceStore implements StoreReader, StoreWriter, StorePersistence {
  #items: StoreItem[]
  #index: StoreIndex
  #revision = 0
  #listeners = new Set<ResourceListener>()

  /** 按 Core 资源契约解析原始快照，省略的 fields 视为空元数据。 */
  static fromSnapshot(snapshot: unknown): ResourceStore {
    const store = new ResourceStore([])
    store.#replaceInitialItems(normalizeStoreSnapshot(snapshot))
    return store
  }

  constructor(items: readonly StoreItem[]) {
    this.#items = cloneStoreItems(items)
    this.#index = indexStoreItems(this.#items)
    registerInternalStore(this, {
      get items() {
        return storeItems()
      },
      editPackages: (plan) => {
        const { items: next, result } = plan(cloneStoreItems(this.#items))
        if (next) this.#commit(next)
        return result
      },
      listBundlesRaw: () => Array.from(this.#index.bundles.values(), ({ bundle }) => this.#resolveBundle(bundle)),
      listResourcesRaw: (query) => {
        const resources: Resource[] = []
        for (const versions of this.#index.resources.values()) {
          const resource = effectiveResource(versions)
          if (resource && matchesResourceQuery(resource, query)) resources.push(resource)
        }
        return resources
      }
    })
    const storeItems = () => this.#items
  }

  #replaceInitialItems(items: StoreItem[]): void {
    this.#items = items
    this.#index = indexStoreItems(items)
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
    const selected = effectiveResource(this.#index.resources.get(id))
    return selected ? structuredClone(selected) : null
  }

  getBundle(id: string): ResourceBundle | null {
    assertResourceId(id)
    const bundle = this.#findBundle(id)
    return bundle ? structuredClone(this.#resolveBundle(bundle)) : null
  }

  listResources(query?: ResourceQuery): readonly Resource[] {
    const resources: Resource[] = []
    for (const versions of this.#index.resources.values()) {
      const resource = effectiveResource(versions)
      if (resource && matchesResourceQuery(resource, query)) resources.push(resource)
    }
    return resources
      .sort((left, right) => compareResourceIds(left.id, right.id))
      .map((resource) => structuredClone(resource))
  }

  listBundles(): readonly ResourceBundle[] {
    return Array.from(this.#index.bundles.values(), ({ bundle }) => structuredClone(this.#resolveBundle(bundle)))
  }

  getResourceVersions(id: string): readonly Resource[] {
    assertResourceId(id)
    const versions = this.#index.resources.get(id)
    const resources: Resource[] = []
    if (versions?.readonly) resources.push(structuredClone(versions.readonly.resource))
    if (versions?.writable) resources.push(structuredClone(versions.writable.resource))
    return resources
  }

  subscribe(listener: ResourceListener, { signal }: ResourceSubscriptionOptions = {}): void {
    if (signal?.aborted) return
    const subscription: ResourceListener = (event) => listener(event)
    this.#listeners.add(subscription)
    signal?.addEventListener('abort', () => this.#listeners.delete(subscription), { once: true })
  }

  /** 按同一份提交前的状态规划，整批校验通过后才发布。 */
  applyChanges(changes: readonly StoreChange[]): void {
    this.#applyChanges(changes)
  }

  writeResource(id: string, write: ResourceWrite): Resource {
    const [written] = this.#applyChanges([{ type: 'write-resource', id, write }])
    return structuredClone(written as Resource)
  }

  deleteResource(id: string): void {
    this.applyChanges([{ type: 'delete-resource', id }])
  }

  writeBundle(id: string, write: ResourceBundleWrite): ResourceBundle {
    const [written] = this.#applyChanges([{ type: 'write-bundle', id, write }])
    return structuredClone(this.#resolveBundle(written as ResourceBundle))
  }

  addResourceToBundle(bundleId: string, resource: ResourceWrite & { id: string }): Resource {
    assertResourceId(bundleId)
    assertResourceId(resource.id)
    assertResourceWrite(resource)

    const { bundle, index } = this.#requireWritableBundleLocation(bundleId)
    if (this.#findBundle(resource.id)) throw createResourceIdBundleConflictError(resource.id)
    if (this.#index.resources.get(resource.id)?.writable)
      throw new Error(`Writable Resource already exists: ${resource.id}`)
    const nextResource = createWrittenResource(resource.id, resource, null)
    const nextItems = this.#items.with(index, {
      ...bundle,
      entries: [...bundle.entries, nextResource]
    })
    this.#commit(nextItems)
    return structuredClone(nextResource)
  }

  removeResourceFromBundle(bundleId: string, resourceId: string): void {
    assertResourceId(bundleId)
    assertResourceId(resourceId)

    const { bundle, index } = this.#requireWritableBundleLocation(bundleId)
    const nextEntries = bundle.entries.filter((entry) => entry.id !== resourceId)
    if (nextEntries.length === bundle.entries.length) {
      throw new Error(`Resource is not a member of ResourceBundle: ${resourceId}`)
    }
    this.#commit(this.#items.with(index, { ...bundle, entries: nextEntries }))
  }

  deleteBundle(id: string): void {
    assertResourceId(id)
    const location = this.#findBundleLocation(id)
    if (!location) return
    if (location.bundle.readonly) throw new Error(`Readonly ResourceBundle cannot be deleted: ${id}`)
    if (location.bundle.entries.length > 0) {
      throw new Error(`Only empty ResourceBundle can be deleted: ${id}`)
    }

    this.#commit(this.#items.toSpliced(location.index, 1))
  }

  exportItems(): StoreItem[] {
    return cloneStoreItems(this.#items)
  }

  #findBundle(id: string): ResourceBundle | null {
    return this.#findBundleLocation(id)?.bundle ?? null
  }

  #findBundleLocation(id: string): BundleLocation | null {
    return this.#index.bundles.get(id) ?? null
  }

  #requireWritableBundleLocation(id: string): BundleLocation {
    const location = this.#findBundleLocation(id)
    if (!location) throw new Error(`ResourceBundle not found: ${id}`)
    if (location.bundle.readonly) throw new Error(`Readonly ResourceBundle cannot be modified: ${id}`)
    return location
  }

  #resolveBundle(bundle: ResourceBundle): ResourceBundle {
    return {
      ...bundle,
      entries: bundle.entries.map((entry) => effectiveResource(this.#index.resources.get(entry.id)) ?? entry)
    }
  }

  #applyChanges(changes: readonly StoreChange[]): (StoreItem | null)[] {
    const targeted = new Set<string>()
    const resources = new Map<Resource, Resource | null>()
    const bundles = new Map<ResourceBundle, ResourceBundle>()
    const modifiedMembers = new Set<ResourceBundle>()
    const added: StoreItem[] = []
    const written = changes.map((change): StoreItem | null => {
      const { id } = change
      assertResourceId(id)
      if (targeted.has(id)) throw new Error(`Duplicate Store change: ${id}`)
      targeted.add(id)

      const bundle = this.#findBundle(id)
      const versions = this.#index.resources.get(id)
      if (change.type === 'write-bundle') {
        if (versions) throw new Error(`Resource id is occupied by a Resource: ${id}`)
        if (bundle?.readonly) throw new Error(`Readonly ResourceBundle cannot be modified or shadowed: ${id}`)
        if (!change.write || typeof change.write !== 'object') throw new Error('Invalid ResourceBundle write.')
        const next = structuredClone(projectBundleWrite(id, change.write))
        if (bundle) bundles.set(bundle, next)
        else added.push(next)
        return next
      }

      const writable = versions?.writable
      if (writable?.bundle) modifiedMembers.add(writable.bundle)
      if (change.type === 'delete-resource') {
        if (writable) resources.set(writable.resource, null)
        else if (versions?.readonly) throw new Error(`Readonly Resource cannot be deleted directly: ${id}`)
        return null
      }

      assertResourceWrite(change.write)
      if (bundle) throw createResourceIdBundleConflictError(id)
      const next = createWrittenResource(id, change.write, writable?.resource ?? null)
      if (writable) resources.set(writable.resource, next)
      else added.push(next)
      return next
    })
    if (!resources.size && !bundles.size && !added.length) return written

    const nextItems: StoreItem[] = []
    for (const item of this.#items) {
      if (isResourceBundle(item)) {
        const replacement = bundles.get(item)
        if (modifiedMembers.has(item)) {
          if (replacement)
            throw new Error(`Cannot replace a ResourceBundle and edit its members in one change: ${item.id}`)
          const entries: Resource[] = []
          for (const entry of item.entries) {
            const value = resources.get(entry)
            if (value !== null) entries.push(value ?? entry)
          }
          nextItems.push({ ...item, entries })
        } else nextItems.push(replacement ?? item)
      } else {
        const value = resources.get(item)
        if (value !== null) nextItems.push(value ?? item)
      }
    }
    this.#commit(nextItems.concat(added))
    return written
  }

  #commit(nextItems: StoreItem[]): void {
    const previous = this.#index
    const next = indexStoreItems(nextItems, previous)
    const changes: ResourceChange[] = []
    for (const [id, versions] of previous.resources) {
      const before = effectiveResource(versions)!
      const after = effectiveResource(next.resources.get(id))
      if (!after) changes.push({ id, previous: structuredClone(before) })
      else if (!sameResource(before, after))
        changes.push({ id, next: structuredClone(after), previous: structuredClone(before) })
    }
    for (const [id, versions] of next.resources)
      if (!previous.resources.has(id)) changes.push({ id, next: structuredClone(effectiveResource(versions)!) })
    changes.sort(
      (left, right) => Number(!left.previous) - Number(!right.previous) || compareResourceIds(left.id, right.id)
    )
    const changedIds = new Set(changes.map(({ id }) => id))
    const bundleIds: string[] = []
    for (const [id, { bundle }] of previous.bundles) {
      const after = next.bundles.get(id)?.bundle
      if (
        !after ||
        !sameBundle(bundle, after) ||
        (changedIds.size > 0 && bundle.entries.some((entry) => changedIds.has(entry.id)))
      )
        bundleIds.push(id)
    }
    for (const id of next.bundles.keys()) if (!previous.bundles.has(id)) bundleIds.push(id)

    this.#items = nextItems
    this.#index = next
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
    const clonedResource = structuredClone(resource)
    const selection = resolveBundle(resource)
    if (!selection) {
      looseResources.push(clonedResource)
      continue
    }

    const existing = bundles.get(selection.id)
    if (existing) {
      if (!sameBundleMetadata(existing, selection, false))
        throw new Error(`ResourceBundle metadata conflict: ${selection.id}`)
      if (selection.moduleAliases) {
        existing.moduleAliases = mergeModuleAliasRecords([existing.moduleAliases, selection.moduleAliases])
      }
      ;(existing.entries as Resource[]).push(clonedResource)
      continue
    }
    bundles.set(selection.id, { ...structuredClone(selection), entries: [clonedResource] })
  }
  return [...looseResources, ...bundles.values()]
}

export function flattenStoreItems(items: readonly StoreItem[]): Resource[] {
  indexStoreItems(items)
  return items.flatMap((item) =>
    isResourceBundle(item) ? item.entries.map((resource) => structuredClone(resource)) : [structuredClone(item)]
  )
}

/** 供包内验证独立快照；返回脱离原对象的物理条目，不创建可写 Store。 */
export function parseStoreSnapshot(input: unknown): StoreItem[] {
  const items = normalizeStoreSnapshot(input)
  indexStoreItems(items)
  return items
}

function normalizeStoreSnapshot(snapshot: unknown): StoreItem[] {
  assertStoreItemsArray(snapshot)
  return snapshot.map((item: unknown): StoreItem => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid Store item.')
    if ('bundleType' in item) {
      const bundle = item as ResourceBundle
      if (!Array.isArray(bundle.entries)) throw createInvalidResourceBundleError(bundle.id)
      const cloned = structuredClone(bundle)
      cloned.entries = cloned.entries.map((entry) => parseSnapshotResource(entry))
      return cloned
    }
    return parseSnapshotResource(structuredClone(item))
  })
}

export function isResourceBundle(item: StoreItem): item is ResourceBundle {
  return Boolean(item && typeof item === 'object' && 'bundleType' in item)
}

export function isPluginResourceBundle(bundle: ResourceBundle): bundle is PluginResourceBundle {
  return bundle.bundleType === 'plugin'
}

function assertResourceId(id: string) {
  if (typeof id !== 'string' || id.length === 0 || /[\r\n\0]/.test(id)) throw new Error(`Invalid Resource id: ${id}`)
}

function assertStoreItemsArray(items: unknown): asserts items is readonly unknown[] {
  if (!Array.isArray(items)) throw new Error('Store items must be an array.')
}

function createInvalidResourceBundleError(id: unknown): Error {
  return new Error(`Invalid ResourceBundle: ${typeof id === 'string' ? id : ''}`)
}

function createResourceIdBundleConflictError(id: string): Error {
  return new Error(`Resource id is occupied by a ResourceBundle: ${id}`)
}

/** 同时校验物理地址，形成只在 Store 内引用原始记录的索引。 */
function indexStoreItems(items: readonly StoreItem[], previous?: StoreIndex): StoreIndex {
  assertStoreItemsArray(items)

  const bundles: StoreIndex['bundles'] = new Map()
  const resources: StoreIndex['resources'] = new Map()
  const register = (resource: Resource, bundle?: ResourceBundle) => {
    const kind = resource.readonly === true ? 'readonly' : 'writable'
    const versions = resources.get(resource.id)
    const location = { resource, bundle }
    if (!versions) resources.set(resource.id, { [kind]: location })
    else {
      if (versions[kind]) throw new Error(`Duplicate Resource version: ${resource.id}`)
      versions[kind] = location
    }
  }
  for (const [index, item] of items.entries()) {
    if (isResourceBundle(item)) {
      if (previous?.bundles.get(item.id)?.bundle !== item) assertResourceBundle(item)
      if (bundles.has(item.id)) throw new Error(`Duplicate ResourceBundle id: ${item.id}`)
      bundles.set(item.id, { bundle: item, index })
      for (const entry of item.entries) register(entry, item)
    } else {
      assertResource(item)
      register(item)
    }
  }
  for (const id of bundles.keys()) if (resources.has(id)) throw createResourceIdBundleConflictError(id)
  const aliases = mergeModuleAliasRecords([...bundles.values()].map(({ bundle }) => bundle.moduleAliases))
  for (const [alias, id] of Object.entries(aliases)) {
    if (alias !== id && resources.has(alias)) throw new Error(`Module alias conflicts with a resource ID: ${alias}`)
  }
  return { bundles, resources }
}

function effectiveResource(versions: ResourceVersions | undefined): Resource | undefined {
  return (versions?.writable ?? versions?.readonly)?.resource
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
  const resource = value as Resource
  assertNotNestedBundle(resource)
  return { ...resource, fields: resource.fields === undefined ? {} : resource.fields }
}

function assertNotNestedBundle(entry: StoreItem): void {
  if (isResourceBundle(entry)) throw new Error('ResourceBundle entries cannot be nested.')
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
    throw createInvalidResourceBundleError(bundle?.id)

  const entryIds = new Set<string>()
  for (const entry of bundle.entries) {
    assertNotNestedBundle(entry)
    assertResource(entry)
    const key = `${entry.id}\u0000${entry.readonly === true}`
    if (entryIds.has(key)) throw new Error(`Duplicate Resource entry: ${entry.id}`)
    entryIds.add(key)
  }

  if (bundle.moduleAliases !== undefined) {
    if (!bundle.moduleAliases || typeof bundle.moduleAliases !== 'object' || Array.isArray(bundle.moduleAliases))
      throw new Error(`ResourceBundle moduleAliases are invalid: ${bundle.id}`)
    const ids = new Set(bundle.entries.map((entry) => entry.id))
    for (const [moduleAlias, resourceId] of Object.entries(bundle.moduleAliases)) {
      if (!moduleAlias.trim() || typeof resourceId !== 'string' || !resourceId.trim())
        throw new Error(`Invalid module alias: ${moduleAlias}`)
      if (!ids.has(resourceId)) throw new Error(`Module alias points outside the Bundle: ${resourceId}`)
    }
  }

  if (bundle.bundleType === 'plugin') {
    const pluginBundle = bundle as PluginResourceBundle
    if (typeof pluginBundle.enabled !== 'boolean')
      throw new Error(`Plugin ResourceBundle enabled must be a boolean: ${bundle.id}`)
    if (typeof pluginBundle.title !== 'string' || pluginBundle.title.trim() === '')
      throw new Error(`Plugin ResourceBundle title must be a non-empty string: ${bundle.id}`)
    assertPluginId(pluginBundle.title)
    const { manifest } = pluginBundle
    assertPluginManifest(manifest)
    if (manifest.id !== pluginBundle.title || bundle.id !== `$:/plugins/${manifest.id}`)
      throw new Error(`Plugin Bundle identity does not match Manifest: ${bundle.id}`)
    if (bundle.entries.some(({ id }) => !id.startsWith(`$:/plugins/${manifest.id}/`)))
      throw new Error(`Plugin Bundle contains a resource outside its namespace: ${bundle.id}`)
    const ids = new Set(bundle.entries.map((entry) => entry.id))
    for (const path of [manifest.entry, manifest.gate, manifest.html, manifest.ui, manifest.contentModules])
      if (path && !ids.has(path)) throw new Error(`Plugin Manifest resource is missing: ${path}`)
    if (manifest.worker) {
      const scripts = new Set(
        bundle.entries.filter(({ content }) => content.mimeType === 'application/javascript').map(({ id }) => id)
      )
      for (const id of [manifest.worker.entry, ...manifest.worker.modules])
        if (!scripts.has(id)) throw new Error(`Plugin Worker script is missing or not JavaScript: ${id}`)
    }
  }

  if (bundle.bundleType === 'dependency') {
    const dependencyBundle = bundle as DependencyResourceBundle
    if (typeof dependencyBundle.title !== 'string' || dependencyBundle.title.trim() === '')
      throw new Error(`Dependency ResourceBundle title must be a non-empty string: ${bundle.id}`)
    if (typeof dependencyBundle.version !== 'string' || dependencyBundle.version.trim() === '')
      throw new Error(`Dependency ResourceBundle version must be a non-empty string: ${bundle.id}`)
    if (
      !dependencyBundle.moduleAliases ||
      typeof dependencyBundle.moduleAliases !== 'object' ||
      Array.isArray(dependencyBundle.moduleAliases)
    )
      throw new Error(`Dependency ResourceBundle moduleAliases are missing: ${bundle.id}`)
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

/** 只采纳 Bundle 写入契约声明的字段。 */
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

function sameBundle(left: ResourceBundle, right: ResourceBundle): boolean {
  if (left === right) return true
  return (
    left.entries.length === right.entries.length &&
    sameBundleMetadata(left, right, true) &&
    left.entries.every((entry, index) => sameResource(entry, right.entries[index]))
  )
}

function sameBundleMetadata(left: ResourceBundle, right: ResourceBundle, compareAliases: boolean): boolean {
  const leftKeys = Object.keys(left).filter(
    (key) =>
      key !== 'entries' &&
      (compareAliases || key !== 'moduleAliases') &&
      (left as unknown as Record<string, unknown>)[key] !== undefined
  )
  const rightKeys = Object.keys(right).filter(
    (key) =>
      key !== 'entries' &&
      (compareAliases || key !== 'moduleAliases') &&
      (right as unknown as Record<string, unknown>)[key] !== undefined
  )
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every(
    (key) =>
      Object.hasOwn(right, key) &&
      deepEqual((left as unknown as Record<string, unknown>)[key], (right as unknown as Record<string, unknown>)[key])
  )
}

function sameResource(left: Resource, right: Resource): boolean {
  if (left === right) return true
  return (
    left.id === right.id &&
    (left.readonly === true ? right.readonly === true : right.readonly !== true) &&
    left.content.mimeType === right.content.mimeType &&
    left.content.data === right.content.data &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt &&
    deepEqual(left.fields, right.fields)
  )
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) return false
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    return left.every((item, index) => deepEqual(item, right[index]))
  }
  const leftRecord = left as Record<string, unknown>
  const rightRecord = right as Record<string, unknown>
  const leftKeys = Object.keys(leftRecord).filter((key) => leftRecord[key] !== undefined)
  const rightKeys = Object.keys(rightRecord).filter((key) => rightRecord[key] !== undefined)
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every((key) => Object.hasOwn(rightRecord, key) && deepEqual(leftRecord[key], rightRecord[key]))
}

function compareResourceIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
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
