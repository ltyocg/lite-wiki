/** HTML 启动快照的结构与解析只属于 Boot；plugin/dependency 等资源契约语义由 Core 校验。 */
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
  /** 裸模块说明符到 Bundle 内 ResourceId 的映射。 */
  moduleAliases?: Readonly<Record<string, string>>
}

export type RuntimeStoreItem = RuntimeResource | RuntimeResourceBundle
export type RuntimeStoreItems = readonly RuntimeStoreItem[]

export function isRuntimeResourceBundle(item: unknown): item is RuntimeResourceBundle {
  return Boolean(item && typeof item === 'object' && 'bundleType' in item)
}

export function parseRuntimeStoreItems(candidate: unknown): RuntimeStoreItems {
  if (!Array.isArray(candidate)) throw new Error('Invalid LiteWiki Store content.')
  return candidate.map((value, index) =>
    isRuntimeResourceBundle(value) ? parseRuntimeResourceBundle(value, index) : assertRuntimeResource(value, index)
  )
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
  return {
    // 浅拷贝 content：准备完成后再改动快照不会影响 Runtime 拿到的资源目录。
    records: selectEffectiveResources(items).map((resource) => ({
      id: resource.id,
      content: { mimeType: resource.content.mimeType, data: resource.content.data }
    })),
    moduleAliases
  }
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

function parseRuntimeResourceBundle(value: unknown, index: number): RuntimeResourceBundle {
  const bundle = value as Partial<RuntimeResourceBundle>
  if (
    !value ||
    typeof value !== 'object' ||
    typeof bundle.id !== 'string' ||
    bundle.id.length === 0 ||
    (bundle.readonly !== undefined && typeof bundle.readonly !== 'boolean') ||
    typeof bundle.bundleType !== 'string' ||
    bundle.bundleType.trim() === '' ||
    !Array.isArray(bundle.entries)
  ) {
    throw new Error('Invalid Store ResourceBundle ' + (index + 1) + ': ' + String(bundle?.id ?? ''))
  }

  for (const [entryIndex, entry] of bundle.entries.entries()) {
    if (isRuntimeResourceBundle(entry)) {
      throw new Error('Nested ResourceBundle entry: ' + (index + 1) + '.' + (entryIndex + 1))
    }
    assertRuntimeResource(entry, entryIndex)
  }

  const result = bundle as RuntimeResourceBundle
  if (result.moduleAliases !== undefined) {
    if (!result.moduleAliases || typeof result.moduleAliases !== 'object' || Array.isArray(result.moduleAliases)) {
      throw new Error('ResourceBundle moduleAliases is invalid: ' + result.id)
    }
    const entryIds = new Set(result.entries.map((entry) => entry.id))
    for (const [moduleAlias, resourceId] of Object.entries(result.moduleAliases)) {
      if (!moduleAlias.trim() || typeof resourceId !== 'string' || !entryIds.has(resourceId)) {
        throw new Error('ResourceBundle moduleAliases is invalid: ' + result.id)
      }
    }
  }
  return result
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
