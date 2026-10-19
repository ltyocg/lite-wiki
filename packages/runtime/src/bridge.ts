/**
 * Boot、Core 和共享 Runtime 之间的浏览器启动协议。
 *
 * Boot 和 Core 会被编译成彼此独立的资源，因此这里不能依赖任何一个
 * 应用包。数据通过 globalThis 上的 Symbol.for 传递，两个包各自编译
 * 后仍然能访问同一个 realm 级对象。
 */
export const runtimeBridgeGlobalSymbolDescription = 'lite-wiki.runtime-bridge'
export const runtimeCompilerGlobalSymbolDescription = 'lite-wiki.runtime-compiler'
export const runtimeCompilerResourceId = '$:/core/runtime-compiler.js'

export type RuntimeResourceLayer = 'bundled' | 'document' | 'ephemeral'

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
  layer: RuntimeResourceLayer
  createdAt?: string
  updatedAt?: string
}

type EffectiveRecord = {
  id: string
  layer: RuntimeResourceLayer
}

/** 按运行时覆盖优先级选择每个 ResourceId 的有效记录，并拒绝重复 layer。 */
export function selectEffectiveRecords<T extends EffectiveRecord>(records: readonly T[]): T[] {
  const variants = new Map<string, Map<RuntimeResourceLayer, T>>()
  for (const record of records) {
    const byLayer = variants.get(record.id) ?? new Map<RuntimeResourceLayer, T>()
    if (byLayer.has(record.layer)) {
      throw new Error(`资源记录重复：${record.id} (${record.layer})`)
    }
    byLayer.set(record.layer, record)
    variants.set(record.id, byLayer)
  }

  return [...variants.values()].flatMap((byLayer) => {
    const record = byLayer.get('ephemeral') ?? byLayer.get('document') ?? byLayer.get('bundled')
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
  return typeof candidate.schemaVersion === 'number' && Array.isArray(candidate.records)
}

function isRuntimeCompiler(value: unknown): value is RuntimeCompiler {
  return Boolean(value) && typeof value === 'object' && typeof (value as RuntimeCompiler).transform === 'function'
}
