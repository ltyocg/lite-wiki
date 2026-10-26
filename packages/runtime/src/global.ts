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
export type RuntimeApi = {
  readRuntimeBridge(): RuntimeBridgeSnapshot
  publishRuntimeCompiler(compiler: RuntimeCompiler): void
  readRuntimeCompiler(): RuntimeCompiler
  readRuntimeEnvironment(): RuntimeEnvironment
  defineSharedObjectKey<T>(id: string): SharedObjectKey<T>
  getGlobalSharedObjectRegistry(): SharedObjectRegistry
  getOrCreateGlobalSharedObjectRegistry(): SharedObjectRegistry
}

/** Runtime 在 Boot、Compiler 等初始化阶段使用的内部写入 API。 */
export type RuntimeInitializationApi = {
  publishRuntimeBridge(snapshot: RuntimeBridgeSnapshot): void
  publishRuntimeEnvironment(environment: RuntimeEnvironment): void
}

type RuntimeGlobalState = {
  bridge?: RuntimeBridgeSnapshot
  compiler?: RuntimeCompiler
  environment?: RuntimeEnvironment
  sharedObjectRegistry?: SharedObjectRegistry
}

const runtimeInitializationGlobalSymbolDescription = 'lite-wiki.runtime.initialization'

const runtimeApis = initializeRuntimeApis()

/** Runtime 暴露给动态模块的统一 API。 */
export const runtimeApi: RuntimeApi = runtimeApis.global

/** Runtime 在初始化阶段使用的内部写入 API，不属于公共全局 API。 */
export const runtimeInitializationApi: RuntimeInitializationApi = runtimeApis.initialization

function initializeRuntimeApis(): {
  global: RuntimeApi
  initialization: RuntimeInitializationApi
} {
  const globalRecord = getGlobalRecord()
  const globalSymbol = Symbol.for(runtimeGlobalSymbolDescription)
  const initializationSymbol = Symbol.for(runtimeInitializationGlobalSymbolDescription)
  const existingGlobal = globalRecord[globalSymbol]
  const existingInitialization = globalRecord[initializationSymbol]
  if (existingGlobal !== undefined || existingInitialization !== undefined) {
    if (!isRuntimeApi(existingGlobal)) throw new Error('LiteWiki Runtime 全局 API 无效。')
    if (!isRuntimeInitializationApi(existingInitialization)) throw new Error('LiteWiki Runtime 初始化 API 无效。')
    return { global: existingGlobal, initialization: existingInitialization }
  }

  const state: RuntimeGlobalState = {}
  const globalApi = createRuntimeApi(state)
  const initializationApi = createRuntimeInitializationApi(state)
  Object.defineProperty(globalRecord, globalSymbol, {
    configurable: false,
    enumerable: false,
    value: globalApi,
    writable: false,
  })
  Object.defineProperty(globalRecord, initializationSymbol, {
    configurable: false,
    enumerable: false,
    value: initializationApi,
    writable: false,
  })
  return { global: globalApi, initialization: initializationApi }
}

function createRuntimeApi(state: RuntimeGlobalState): RuntimeApi {
  return {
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

function createRuntimeInitializationApi(state: RuntimeGlobalState): RuntimeInitializationApi {
  return {
    publishRuntimeBridge(snapshot) {
      if (state.bridge !== undefined) throw new Error('LiteWiki Runtime Bridge 已经初始化。')
      state.bridge = snapshot
    },
    publishRuntimeEnvironment(environment) {
      if (state.environment !== undefined) throw new Error('LiteWiki Runtime Environment 已经初始化。')
      state.environment = environment
    },
  }
}

export function defineSharedObjectKey<T>(id: string): SharedObjectKey<T> {
  return runtimeApi.defineSharedObjectKey(id)
}

export function getGlobalSharedObjectRegistry(): SharedObjectRegistry {
  return runtimeApi.getGlobalSharedObjectRegistry()
}

export function getOrCreateGlobalSharedObjectRegistry(): SharedObjectRegistry {
  return runtimeApi.getOrCreateGlobalSharedObjectRegistry()
}

function isRuntimeApi(value: unknown): value is RuntimeApi {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<RuntimeApi>
  return (
    typeof candidate.readRuntimeBridge === 'function' &&
    typeof candidate.publishRuntimeCompiler === 'function' &&
    typeof candidate.readRuntimeCompiler === 'function' &&
    typeof candidate.readRuntimeEnvironment === 'function' &&
    typeof candidate.defineSharedObjectKey === 'function' &&
    typeof candidate.getGlobalSharedObjectRegistry === 'function' &&
    typeof candidate.getOrCreateGlobalSharedObjectRegistry === 'function'
  )
}

function isRuntimeInitializationApi(value: unknown): value is RuntimeInitializationApi {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<RuntimeInitializationApi>
  return (
    typeof candidate.publishRuntimeBridge === 'function' &&
    typeof candidate.publishRuntimeEnvironment === 'function'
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
