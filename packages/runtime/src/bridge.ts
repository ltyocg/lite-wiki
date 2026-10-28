/**
 * Boot、Core 和共享 Runtime 之间的浏览器启动协议。
 *
 * 全局状态由 Runtime 统一管理；Boot、Core 通过 Runtime 导出的 API 访问，
 * 动态生成模块通过 Runtime 约定的 Symbol.for 入口访问同一个 API。
 */
export const runtimeCompilerResourceId = '$:/core/compiler.js'

/** Boot、Core 和构建流程共用的应用系统入口 ResourceId。 */
export const systemMainPath = '$:/core/main.js'

export type RuntimeResourceVariant = 'original' | 'shadow'

/** 资源内容的统一表示；mimeType 同时决定 data 的编码方式。 */
export type RuntimeResourceContent = {
  /** 内容的 MIME 类型；文本格式（isTextMimeType）的 data 是原文，其余为 base64 编码。 */
  mimeType: string
  /** 文本格式为原文，其余为 base64 编码的字节。 */
  data: string
}

/** Boot、Core Platform 和 Preview Worker 共用的资源记录形状。 */
export type RuntimeResourceRecord = {
  id: string
  content: RuntimeResourceContent
  fields: Readonly<Record<string, unknown>>
  variant: RuntimeResourceVariant
  editable: boolean
  createdAt?: string
  updatedAt?: string
}

export type RuntimeResourcePackageDescriptor = {
  id: string
  title?: string
  description?: string
  version?: string
  requires?: readonly string[]
  entry?: string
  visible?: boolean
}

export type RuntimeResourcePackageEntry = {
  id: string
  content: RuntimeResourceContent
  fields: Readonly<Record<string, unknown>>
  createdAt?: string
  updatedAt?: string
}

export type RuntimeResourcePackageRecord = {
  id: string
  package: RuntimeResourcePackageDescriptor
  variant: RuntimeResourceVariant
  editable: boolean
  entries: readonly RuntimeResourcePackageEntry[]
}

export type RuntimeResourceSnapshot = (RuntimeResourceRecord | RuntimeResourcePackageRecord)[]

/** 文本格式的 mimeType 白名单；不在白名单内的一律按 base64 存储，保证任意字节不丢失。 */
const textualMimeTypes = new Set(['application/javascript', 'application/json', 'application/xml', 'image/svg+xml'])

/** 判断资源内容是否为文本格式；文本格式在 data 中保留原文，其余 mimeType 的 data 是 base64。 */
export function isTextMimeType(mimeType: string): boolean {
  return mimeType.startsWith('text/') || textualMimeTypes.has(mimeType)
}

type EffectiveRecord = {
  id: string
  variant: RuntimeResourceVariant
}

/** 选择每个 ResourceId 的 effective 记录；shadow 覆盖 original。 */
export function selectEffectiveRecords<T extends EffectiveRecord>(records: readonly T[]): T[] {
  const variants = new Map<string, { original?: T; shadow?: T }>()
  for (const record of records) {
    const byVariant = variants.get(record.id) ?? {}
    if (byVariant[record.variant]) {
      throw new Error(`Duplicate resource record: ${record.id} (${record.variant})`)
    }
    byVariant[record.variant] = record
    variants.set(record.id, byVariant)
  }

  return [...variants.values()].flatMap((byVariant) => {
    const record = byVariant.shadow ?? byVariant.original
    return record ? [record] : []
  })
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

/** Boot 发布到 Runtime 的物理资源集合快照；结构由 Boot 在发布前完整校验，类型即契约。 */
export type RuntimeBridgeSnapshot = RuntimeResourceSnapshot

/** 将物理集合展开为 Runtime Module Loader 使用的扁平资源记录。 */
export function materializeRuntimeResourceSnapshot(snapshot: RuntimeResourceSnapshot): RuntimeResourceRecord[] {
  return snapshot.flatMap((root) => {
    if (!isRuntimeResourcePackageRecord(root)) return [root]
    return root.entries.map((entry) => ({
      ...entry,
      variant: root.variant,
      editable: root.editable,
    }))
  })
}

function isRuntimeResourcePackageRecord(
  root: RuntimeResourceRecord | RuntimeResourcePackageRecord,
): root is RuntimeResourcePackageRecord {
  return Boolean(root && typeof root === 'object' && 'package' in root && 'entries' in root)
}
