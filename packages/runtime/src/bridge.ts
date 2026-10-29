/**
 * Boot、Core 和共享 Runtime 之间的浏览器启动协议。
 *
 * Runtime 只接收 StoreItem[]，并把其中所有 Resource 展开为 effective 资源列表。
 * ResourceBundle 不存在 shadow；资源的 readonly: false 版本按全局 id 覆盖 readonly: true 版本。
 */

export const runtimeCompilerResourceId = '$:/core/compiler.js'
export const systemMainPath = '$:/core/main.js'

export type RuntimeResourceContent = {
  mimeType: string
  data: string
}

export type RuntimeResource = {
  id: string
  readonly?: boolean
  content: RuntimeResourceContent
  fields: Readonly<Record<string, unknown>>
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
  requires?: readonly string[]
  moduleAliases?: Readonly<Record<string, string>>
}

export type RuntimeStoreItem = RuntimeResource | RuntimeResourceBundle
export type RuntimeStoreItems = readonly RuntimeStoreItem[]

export function isRuntimeResourceBundle(item: RuntimeStoreItem): item is RuntimeResourceBundle {
  return Boolean(item && typeof item === 'object' && 'bundleType' in item)
}

export function isTextMimeType(mimeType: string): boolean {
  return mimeType.startsWith('text/') ||
    mimeType === 'application/javascript' ||
    mimeType === 'application/json' ||
    mimeType === 'application/xml' ||
    mimeType === 'image/svg+xml'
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

export type RuntimeCompilerTransformOptions = {
  filePath: string
  jsxRuntime?: 'automatic'
  production?: boolean
  transforms: readonly ('typescript' | 'jsx' | 'imports')[]
}

export type RuntimeCompiler = {
  transform(source: string, options: RuntimeCompilerTransformOptions): string
}

export type RuntimeBridgeItems = RuntimeStoreItems
