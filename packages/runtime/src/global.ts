import type { RuntimeBridgeSnapshot, RuntimeCompiler } from './bridge.ts'
import type { RuntimeEnvironment } from './index.ts'

declare const sharedObjectValue: unique symbol

/** 跨模块共享对象的稳定 key。 */
export type SharedObjectKey<T> = string & {
  readonly [sharedObjectValue]: T
}

/** 当前 JavaScript realm 中共享对象注册表的接口。 */
export interface SharedObjectRegistry {
  has<T>(key: SharedObjectKey<T>): boolean
  get<T>(key: SharedObjectKey<T>): T | undefined
  require<T>(key: SharedObjectKey<T>): T
  set<T>(key: SharedObjectKey<T>, value: T): void
  delete<T>(key: SharedObjectKey<T>, expectedValue?: T): boolean
}

/** Runtime API 在当前 realm 中使用的唯一 Symbol.for 描述。 */
export const runtimeGlobalSymbolDescription = 'lite-wiki.runtime'

/** Runtime 在当前 realm 中暴露的统一全局协议 API。 */
export type RuntimeGlobalApi = {
  publishRuntimeBridge(snapshot: RuntimeBridgeSnapshot): void
  readRuntimeBridge(): RuntimeBridgeSnapshot
  publishRuntimeCompiler(compiler: RuntimeCompiler): void
  readRuntimeCompiler(): RuntimeCompiler
  publishRuntimeEnvironment(environment: RuntimeEnvironment): void
  readRuntimeEnvironment(): RuntimeEnvironment
  defineSharedObjectKey<T>(id: string): SharedObjectKey<T>
  getGlobalSharedObjectRegistry(): SharedObjectRegistry
  getOrCreateGlobalSharedObjectRegistry(): SharedObjectRegistry
}

type RuntimeGlobalState = {
  bridge?: RuntimeBridgeSnapshot
  compiler?: RuntimeCompiler
  environment?: RuntimeEnvironment
  sharedObjectRegistry?: SharedObjectRegistry
}

/** Runtime 暴露给动态模块的统一 API。 */
export const runtimeGlobalApi: RuntimeGlobalApi = initializeRuntimeGlobalApi()

function initializeRuntimeGlobalApi(): RuntimeGlobalApi {
  const globalRecord = getGlobalRecord()
  const symbol = Symbol.for(runtimeGlobalSymbolDescription)
  const existing = globalRecord[symbol]
  if (existing !== undefined) {
    if (!isRuntimeGlobalApi(existing)) throw new Error('LiteWiki Runtime 全局 API 无效。')
    return existing
  }

  const state: RuntimeGlobalState = {}
  const api: RuntimeGlobalApi = createRuntimeGlobalApi(state)
  Object.defineProperty(globalRecord, symbol, {
    configurable: false,
    enumerable: false,
    value: api,
    writable: false,
  })
  return api
}

function createRuntimeGlobalApi(state: RuntimeGlobalState): RuntimeGlobalApi {
  return {
    publishRuntimeBridge(snapshot) {
      if (state.bridge !== undefined) throw new Error('LiteWiki Runtime Bridge 已经初始化。')
      state.bridge = snapshot
    },
    readRuntimeBridge() {
      const snapshot = state.bridge
      if (!isRuntimeBridgeSnapshot(snapshot)) throw new Error('LiteWiki Runtime Bridge 尚未初始化。')
      return snapshot
    },
    publishRuntimeCompiler(compiler) {
      if (state.compiler !== undefined) throw new Error('LiteWiki Runtime Compiler 已经初始化。')
      state.compiler = compiler
    },
    readRuntimeCompiler() {
      const compiler = state.compiler
      if (!isRuntimeCompiler(compiler)) throw new Error('LiteWiki Runtime Compiler 尚未初始化。')
      return compiler
    },
    publishRuntimeEnvironment(environment) {
      if (state.environment !== undefined) throw new Error('LiteWiki Runtime Environment 已经初始化。')
      state.environment = environment
    },
    readRuntimeEnvironment() {
      const environment = state.environment
      if (!isRuntimeEnvironment(environment)) throw new Error('LiteWiki Runtime Environment 尚未初始化。')
      return environment
    },
    defineSharedObjectKey<T>(id: string): SharedObjectKey<T> {
      if (!id.trim()) throw new Error('共享对象 key 不能为空。')
      return id as SharedObjectKey<T>
    },
    getGlobalSharedObjectRegistry() {
      const registry = state.sharedObjectRegistry
      if (!isSharedObjectRegistry(registry)) throw new Error('LiteWiki 共享对象注册表尚未初始化。')
      return registry
    },
    getOrCreateGlobalSharedObjectRegistry() {
      if (state.sharedObjectRegistry) return state.sharedObjectRegistry

      const values = new Map<string, unknown>()
      const registry: SharedObjectRegistry = {
        delete<T>(key: SharedObjectKey<T>, expectedValue?: T): boolean {
          if (!values.has(key)) return false
          if (arguments.length > 1 && values.get(key) !== expectedValue) return false
          return values.delete(key)
        },
        get<T>(key: SharedObjectKey<T>): T | undefined {
          return values.get(key) as T | undefined
        },
        has<T>(key: SharedObjectKey<T>): boolean {
          return values.has(key)
        },
        require<T>(key: SharedObjectKey<T>): T {
          const value = values.get(key)
          if (value === undefined) throw new Error(`未找到共享对象：${key}`)
          return value as T
        },
        set<T>(key: SharedObjectKey<T>, value: T): void {
          values.set(key, value)
        },
      }
      return (state.sharedObjectRegistry = registry)
    },
  }
}

export function defineSharedObjectKey<T>(id: string): SharedObjectKey<T> {
  return runtimeGlobalApi.defineSharedObjectKey(id)
}

export function getGlobalSharedObjectRegistry(): SharedObjectRegistry {
  return runtimeGlobalApi.getGlobalSharedObjectRegistry()
}

export function getOrCreateGlobalSharedObjectRegistry(): SharedObjectRegistry {
  return runtimeGlobalApi.getOrCreateGlobalSharedObjectRegistry()
}

function isRuntimeGlobalApi(value: unknown): value is RuntimeGlobalApi {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<RuntimeGlobalApi>
  return (
    typeof candidate.publishRuntimeBridge === 'function' &&
    typeof candidate.readRuntimeBridge === 'function' &&
    typeof candidate.publishRuntimeCompiler === 'function' &&
    typeof candidate.readRuntimeCompiler === 'function' &&
    typeof candidate.publishRuntimeEnvironment === 'function' &&
    typeof candidate.readRuntimeEnvironment === 'function' &&
    typeof candidate.defineSharedObjectKey === 'function' &&
    typeof candidate.getGlobalSharedObjectRegistry === 'function' &&
    typeof candidate.getOrCreateGlobalSharedObjectRegistry === 'function'
  )
}

function isRuntimeBridgeSnapshot(value: unknown): value is RuntimeBridgeSnapshot {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<RuntimeBridgeSnapshot>
  return Array.isArray(candidate.records)
}

function isRuntimeCompiler(value: unknown): value is RuntimeCompiler {
  return Boolean(value) && typeof value === 'object' && typeof (value as RuntimeCompiler).transform === 'function'
}

function isRuntimeEnvironment(value: unknown): value is RuntimeEnvironment {
  if (!value || typeof value !== 'object') return false
  const loader = (value as Partial<RuntimeEnvironment>).loader
  return Boolean(loader) && typeof loader?.import === 'function'
}

function isSharedObjectRegistry(value: unknown): value is SharedObjectRegistry {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<SharedObjectRegistry>
  return (
    typeof candidate.delete === 'function' &&
    typeof candidate.get === 'function' &&
    typeof candidate.has === 'function' &&
    typeof candidate.require === 'function' &&
    typeof candidate.set === 'function'
  )
}

function getGlobalRecord(): Record<PropertyKey, unknown> {
  return globalThis as Record<PropertyKey, unknown>
}
