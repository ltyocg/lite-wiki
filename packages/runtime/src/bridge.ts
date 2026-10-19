/**
 * Boot、Core 和共享 Runtime 之间的浏览器启动协议。
 *
 * 全局状态由 Runtime 统一管理；Boot、Core 通过 Runtime 导出的 API 访问，
 * 动态生成模块通过 Runtime 约定的 Symbol.for 入口访问同一个 API。
 */
import { getRuntimeGlobalApi } from './global.ts'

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
}

export function publishRuntimeBridge(snapshot: RuntimeBridgeSnapshot): void {
  getRuntimeGlobalApi().publishRuntimeBridge(snapshot)
}

export function readRuntimeBridge(): RuntimeBridgeSnapshot {
  return getRuntimeGlobalApi().readRuntimeBridge()
}

export function publishRuntimeCompiler(compiler: RuntimeCompiler): void {
  getRuntimeGlobalApi().publishRuntimeCompiler(compiler)
}

export function readRuntimeCompiler(): RuntimeCompiler {
  return getRuntimeGlobalApi().readRuntimeCompiler()
}
