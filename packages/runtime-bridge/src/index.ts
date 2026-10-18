/**
 * Boot 与 Core 之间唯一共享的浏览器启动协议。
 *
 * Boot 和 Core 会被编译成彼此独立的资源，因此这里不能依赖任何一个
 * 应用包。数据通过 globalThis 上的 Symbol.for 传递，两个包各自编译
 * 后仍然能访问同一个 realm 级对象。
 */
export const runtimeBridgeGlobalSymbolDescription = 'lite-wiki.runtime-bridge'
export const runtimeCompilerGlobalSymbolDescription = 'lite-wiki.runtime-compiler'
export const runtimeCompilerResourceId = '$:/core/runtime-compiler.js'

export type RuntimeResourcePersistence = 'seed' | 'document' | 'ephemeral'

/** Boot、Core Platform 和 Preview Worker 共用的文本资源记录形状。 */
export type RuntimeResourceRecord = {
  id: string
  content: {
    kind: 'text'
    mimeType: string
    text: string
  }
  fields: Readonly<Record<string, unknown>>
  origin: { kind: string; [key: string]: unknown }
  persistence: RuntimeResourcePersistence
  createdAt?: string
  updatedAt?: string
}

type EffectiveRecord = {
  id: string
  persistence: RuntimeResourcePersistence
}

/** 按运行时覆盖优先级选择每个 ResourceId 的有效记录，并拒绝重复 persistence。 */
export function selectEffectiveRecords<T extends EffectiveRecord>(records: readonly T[]): T[] {
  const variants = new Map<string, Map<RuntimeResourcePersistence, T>>()
  for (const record of records) {
    const byPersistence = variants.get(record.id) ?? new Map<RuntimeResourcePersistence, T>()
    if (byPersistence.has(record.persistence)) {
      throw new Error(`资源记录重复：${record.id} (${record.persistence})`)
    }
    byPersistence.set(record.persistence, record)
    variants.set(record.id, byPersistence)
  }

  return [...variants.values()].flatMap((byPersistence) => {
    const record = byPersistence.get('ephemeral') ?? byPersistence.get('document') ?? byPersistence.get('seed')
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

export interface RuntimeBridgeSnapshot {
  readonly records: readonly unknown[]
  readonly schemaVersion: number
}

export function publishRuntimeBridge(snapshot: RuntimeBridgeSnapshot): void {
  const globalRecord = globalThis as Record<PropertyKey, unknown>
  const symbol = Symbol.for(runtimeBridgeGlobalSymbolDescription)
  if (globalRecord[symbol] !== undefined) {
    throw new Error('LiteWiki Runtime Bridge 已经初始化。')
  }
  globalRecord[symbol] = snapshot
}

export function readRuntimeBridge(): RuntimeBridgeSnapshot {
  const snapshot = (globalThis as Record<PropertyKey, unknown>)[Symbol.for(runtimeBridgeGlobalSymbolDescription)]
  if (!isRuntimeBridgeSnapshot(snapshot)) {
    throw new Error('LiteWiki Runtime Bridge 尚未初始化。')
  }
  return snapshot
}

export function publishRuntimeCompiler(compiler: RuntimeCompiler): void {
  const globalRecord = globalThis as Record<PropertyKey, unknown>
  const symbol = Symbol.for(runtimeCompilerGlobalSymbolDescription)
  if (globalRecord[symbol] !== undefined) {
    throw new Error('LiteWiki Runtime Compiler 已经初始化。')
  }
  globalRecord[symbol] = compiler
}

export function readRuntimeCompiler(): RuntimeCompiler {
  const compiler = (globalThis as Record<PropertyKey, unknown>)[Symbol.for(runtimeCompilerGlobalSymbolDescription)]
  if (!isRuntimeCompiler(compiler)) {
    throw new Error('LiteWiki Runtime Compiler 尚未初始化。')
  }
  return compiler
}

function isRuntimeBridgeSnapshot(value: unknown): value is RuntimeBridgeSnapshot {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<RuntimeBridgeSnapshot>
  return typeof candidate.schemaVersion === 'number' && Array.isArray(candidate.records) && !('moduleUrls' in candidate)
}

function isRuntimeCompiler(value: unknown): value is RuntimeCompiler {
  return Boolean(value) && typeof value === 'object' && typeof (value as RuntimeCompiler).transform === 'function'
}
