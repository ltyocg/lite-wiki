/**
 * Boot 与 Core 之间唯一共享的浏览器启动协议。
 *
 * Boot 和 Core 会被编译成彼此独立的资源，因此这里不能依赖任何一个
 * 应用包。数据通过 globalThis 上的 Symbol.for 传递，两个包各自编译
 * 后仍然能访问同一个 realm 级对象。
 */
export const runtimeBridgeGlobalSymbolDescription = 'lite-wiki.runtime-bridge'

export interface RuntimeBridgeSnapshot {
  readonly moduleUrls: Readonly<Record<string, string>>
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

function isRuntimeBridgeSnapshot(value: unknown): value is RuntimeBridgeSnapshot {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<RuntimeBridgeSnapshot>
  return (
    typeof candidate.schemaVersion === 'number' &&
    Array.isArray(candidate.records) &&
    Boolean(candidate.moduleUrls) &&
    typeof candidate.moduleUrls === 'object' &&
    !Array.isArray(candidate.moduleUrls)
  )
}
