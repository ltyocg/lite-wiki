/** HTML 启动快照的结构与解析只属于 Boot。 */
import type { ModuleResource } from '@lite-wiki/runtime'

export type RuntimeResourceContent = {
  mimeType: string
  data: string
}

export type RuntimeResource = {
  id: string
  readonly?: boolean
  content: RuntimeResourceContent
  fields?: Readonly<Record<string, unknown>>
  createdAt?: string
  updatedAt?: string
}

export type RuntimeResourceBundle = {
  id: string
  readonly?: boolean
  bundleType: string
  entries: readonly RuntimeResource[]
  title?: string
  description?: string
  version?: string
  manifest?: {
    id: string
    version: string
    entry: string
    assets: readonly { kind: string; path: string }[]
    workers: readonly { name: string; entry: string; bootstrap?: readonly string[] }[]
    html?: string
  }
  /** 裸模块说明符到 Bundle 内 ResourceId 的映射。 */
  moduleAliases?: Readonly<Record<string, string>>
}

export type RuntimeStoreItem = RuntimeResource | RuntimeResourceBundle
export type RuntimeStoreItems = readonly RuntimeStoreItem[]

export function isRuntimeResourceBundle(item: RuntimeStoreItem): item is RuntimeResourceBundle {
  return Boolean(item && typeof item === 'object' && 'bundleType' in item)
}

export function parseRuntimeStoreItems(candidate: unknown): RuntimeStoreItems {
  if (!Array.isArray(candidate)) throw new Error('Invalid LiteWiki Store content.')

  const items = candidate.map((value, index) =>
    isRuntimeResourceBundleCandidate(value)
      ? assertRuntimeResourceBundle(value, index)
      : assertRuntimeResource(value, index)
  )
  assertStoreItems(items)
  return items
}

/** 展开启动快照并选择生效资源，将资源目录和模块别名交给 Runtime。 */
export function prepareRuntimeResources(items: RuntimeStoreItems): {
  records: ModuleResource[]
  moduleAliases: Readonly<Record<string, string>>
} {
  const moduleAliases: Record<string, string> = {}
  for (const item of items) {
    if (!isRuntimeResourceBundle(item)) continue
    for (const [moduleAlias, resourceId] of Object.entries(item.moduleAliases ?? {})) {
      if (Object.hasOwn(moduleAliases, moduleAlias) && moduleAliases[moduleAlias] !== resourceId) {
        throw new Error('Module alias conflict: ' + moduleAlias)
      }
      moduleAliases[moduleAlias] = resourceId
    }
  }
  const records = selectEffectiveResources(items).map((resource) => ({
    id: resource.id,
    content: { mimeType: resource.content.mimeType, data: resource.content.data },
  }))
  return { records, moduleAliases }
}

export function selectEffectiveResources(items: RuntimeStoreItems): RuntimeResource[] {
  const resources = new Map<string, RuntimeResource>()
  for (const item of items) {
    const entries = isRuntimeResourceBundle(item) ? item.entries : [item]
    for (const resource of entries) {
      const existing = resources.get(resource.id)
      if (!existing || (existing.readonly === true && resource.readonly !== true)) {
        resources.set(resource.id, resource)
      }
    }
  }
  return [...resources.values()]
}

function isRuntimeResourceBundleCandidate(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && 'bundleType' in value)
}

function assertRuntimeResource(value: unknown, index: number): RuntimeResource {
  if (!value || typeof value !== 'object') {
    throw new Error('Invalid Store Resource ' + (index + 1) + '.')
  }
  const resource = value as Partial<RuntimeResource>
  if (
    typeof resource.id !== 'string' ||
    resource.id.length === 0 ||
    (resource.readonly !== undefined && typeof resource.readonly !== 'boolean') ||
    !resource.content ||
    typeof resource.content !== 'object' ||
    typeof resource.content.mimeType !== 'string' ||
    typeof resource.content.data !== 'string' ||
    (resource.fields !== undefined &&
      (!resource.fields || typeof resource.fields !== 'object' || Array.isArray(resource.fields)))
  ) {
    throw new Error('Invalid Store Resource ' + (index + 1) + ': ' + String(resource.id ?? ''))
  }
  return resource as RuntimeResource
}

function assertRuntimeResourceBundle(value: unknown, index: number): RuntimeResourceBundle {
  if (!value || typeof value !== 'object') {
    throw new Error('Invalid Store ResourceBundle ' + (index + 1) + '.')
  }
  const bundle = value as Partial<RuntimeResourceBundle>
  if (
    typeof bundle.id !== 'string' ||
    bundle.id.length === 0 ||
    (bundle.readonly !== undefined && typeof bundle.readonly !== 'boolean') ||
    typeof bundle.bundleType !== 'string' ||
    bundle.bundleType.trim() === '' ||
    !Array.isArray(bundle.entries) ||
    (bundle.title !== undefined && typeof bundle.title !== 'string') ||
    (bundle.description !== undefined && typeof bundle.description !== 'string') ||
    (bundle.moduleAliases !== undefined &&
      (!bundle.moduleAliases || typeof bundle.moduleAliases !== 'object' || Array.isArray(bundle.moduleAliases)))
  ) {
    throw new Error('Invalid Store ResourceBundle ' + (index + 1) + ': ' + String(bundle.id ?? ''))
  }

  const entries = bundle.entries.map((entry, entryIndex) => {
    if (isRuntimeResourceBundleCandidate(entry)) {
      throw new Error('Nested ResourceBundle entry: ' + (index + 1) + '.' + (entryIndex + 1))
    }
    return assertRuntimeResource(entry, index * 100000 + entryIndex + 1)
  })

  const result = { ...bundle, entries } as RuntimeResourceBundle

  if (result.bundleType === 'plugin') {
    if (typeof result.title !== 'string' || result.title.trim() === '') {
      throw new Error('Plugin ResourceBundle title is missing: ' + result.id)
    }
    if (typeof result.version !== 'string' || result.version.trim() === '') {
      throw new Error('Plugin ResourceBundle version is missing: ' + result.id)
    }
    const manifest = result.manifest
    if (
      !manifest ||
      manifest.id !== result.title ||
      manifest.version !== result.version ||
      result.id !== '$:/plugins/' + manifest.id ||
      typeof manifest.entry !== 'string' ||
      !Array.isArray(manifest.assets) ||
      !Array.isArray(manifest.workers)
    )
      throw new Error('Plugin ResourceBundle Manifest is invalid: ' + result.id)
    const entryIds = entries.filter(
      (entry) =>
        entry.id === '$:/plugins/' + result.title + '/index.js' ||
        entry.id === '$:/plugins/' + result.title + '/index.ts' ||
        entry.id === '$:/plugins/' + result.title + '/index.tsx'
    )
    if (entryIds.length !== 1 || entryIds[0].id !== manifest.entry) {
      throw new Error(
        'Plugin ResourceBundle must contain exactly one index.js, index.ts or index.tsx entry: ' + result.id,
      )
    }
  }

  if (result.moduleAliases) {
    const entryIds = new Set(entries.map((entry) => entry.id))
    for (const [moduleAlias, resourceId] of Object.entries(result.moduleAliases)) {
      if (!moduleAlias.trim() || typeof resourceId !== 'string' || !entryIds.has(resourceId)) {
        throw new Error('ResourceBundle moduleAliases is invalid: ' + result.id)
      }
    }
  }

  if (result.bundleType === 'dependency') {
    if (typeof result.version !== 'string' || result.version.trim() === '') {
      throw new Error('Dependency ResourceBundle version is missing: ' + result.id)
    }
    if (!result.moduleAliases) throw new Error('Dependency ResourceBundle moduleAliases is missing: ' + result.id)
  }

  return result
}

function assertStoreItems(items: readonly RuntimeStoreItem[]): void {
  const bundleIds = new Set<string>()
  const resources = new Map<string, { readonly: number; writable: number }>()

  for (const item of items) {
    if (isRuntimeResourceBundle(item)) {
      if (bundleIds.has(item.id)) throw new Error('Duplicate ResourceBundle id: ' + item.id)
      bundleIds.add(item.id)
      for (const entry of item.entries) countResource(resources, entry)
      continue
    }
    countResource(resources, item)
  }

  for (const item of items) {
    if (isRuntimeResourceBundle(item)) {
      for (const entry of item.entries)
        if (bundleIds.has(entry.id)) throw new Error('Resource id is occupied by a ResourceBundle: ' + entry.id)
    } else if (bundleIds.has(item.id)) throw new Error('Resource id is occupied by a ResourceBundle: ' + item.id)
  }
}

function countResource(
  resources: Map<string, { readonly: number; writable: number }>,
  resource: RuntimeResource,
): void {
  const counts = resources.get(resource.id) ?? { readonly: 0, writable: 0 }
  if (resource.readonly) counts.readonly += 1
  else counts.writable += 1
  if (counts.readonly > 1 || counts.writable > 1) {
    throw new Error('Duplicate Resource version: ' + resource.id)
  }
  resources.set(resource.id, counts)
}
