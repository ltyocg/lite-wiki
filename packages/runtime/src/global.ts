import { type ModuleResource, type RuntimeCompiler, runtimeGlobalSymbolDescription } from './bridge.ts'
import type { RuntimeModuleLoader, RuntimeResourceCatalog } from './index.ts'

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
export { runtimeGlobalSymbolDescription } from './bridge.ts'

/** Runtime 在当前 realm 中暴露的统一全局协议 API。 */
export type RuntimeApi = {
  /** 原始启动快照；读取方按自己的资源契约解析。 */
  readRuntimeBridge(): unknown
  readRuntimeRecords(): readonly ModuleResource[]
  publishRuntimeCompiler(compiler: RuntimeCompiler): void
  readRuntimeCompiler(): RuntimeCompiler
  readRuntimeLoader(): RuntimeModuleLoader
  defineSharedObjectKey<T>(id: string): SharedObjectKey<T>
  getGlobalSharedObjectRegistry(): SharedObjectRegistry
  getOrCreateGlobalSharedObjectRegistry(): SharedObjectRegistry
}

/** Runtime 在 Boot、Compiler 等初始化阶段使用的内部写入 API。 */
export type RuntimeInitializationApi = {
  setRuntimeBridge(snapshot: unknown, catalog: RuntimeResourceCatalog, loader: RuntimeModuleLoader): void
  clearRuntimeCompiler(): void
}

type RuntimeGlobalState = {
  bridge?: unknown
  records?: readonly ModuleResource[]
  compiler?: RuntimeCompiler
  loader?: RuntimeModuleLoader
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
  // Runtime 源码可能随 Boot、Core、Preview 各自带一份副本进入同一页面；
  // Symbol.for 让所有副本落到同一份全局状态，而不是各自初始化。
  const existingGlobal = globalRecord[globalSymbol]
  const existingInitialization = globalRecord[initializationSymbol]
  if (existingGlobal !== undefined || existingInitialization !== undefined) {
    if (!isRuntimeApi(existingGlobal)) throw new Error('Invalid LiteWiki Runtime global API.')
    if (!isRuntimeInitializationApi(existingInitialization))
      throw new Error('Invalid LiteWiki Runtime initialization API.')
    return { global: existingGlobal, initialization: existingInitialization }
  }

  const state: RuntimeGlobalState = {}
  const globalApi = createRuntimeApi(state)
  const initializationApi = createRuntimeInitializationApi(state)
  // 不可重写、不可重配置：任何后加载的副本都无法替换全局 API，保证所有模块看到同一实例。
  Object.defineProperty(globalRecord, globalSymbol, {
    configurable: false,
    enumerable: false,
    value: globalApi,
    writable: false
  })
  Object.defineProperty(globalRecord, initializationSymbol, {
    configurable: false,
    enumerable: false,
    value: initializationApi,
    writable: false
  })
  return { global: globalApi, initialization: initializationApi }
}

function createRuntimeApi(state: RuntimeGlobalState): RuntimeApi {
  return {
    readRuntimeBridge() {
      const bridge = state.bridge
      if (state.records === undefined) throw new Error('LiteWiki Runtime Bridge is not initialized yet.')
      return bridge
    },
    readRuntimeRecords() {
      if (!state.loader) throw new Error('LiteWiki Runtime Bridge is not initialized yet.')
      return state.loader.catalog.list()
    },
    publishRuntimeCompiler(compiler) {
      if (state.compiler !== undefined) throw new Error('LiteWiki Runtime Compiler is already initialized.')
      state.compiler = compiler
    },
    readRuntimeCompiler() {
      const compiler = state.compiler
      if (!isRuntimeCompiler(compiler)) throw new Error('LiteWiki Runtime Compiler is not initialized yet.')
      return compiler
    },
    readRuntimeLoader() {
      const loader = state.loader
      if (!isRuntimeLoader(loader)) throw new Error('LiteWiki Runtime Loader is not initialized yet.')
      return loader
    },
    defineSharedObjectKey<T>(id: string): SharedObjectKey<T> {
      if (!id.trim()) throw new Error('Shared object key cannot be empty.')
      return id as SharedObjectKey<T>
    },
    getGlobalSharedObjectRegistry() {
      const registry = state.sharedObjectRegistry
      if (!isSharedObjectRegistry(registry)) throw new Error('LiteWiki shared object registry is not initialized yet.')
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
          if (value === undefined) throw new Error(`Shared object not found: ${key}`)
          return value as T
        },
        set<T>(key: SharedObjectKey<T>, value: T): void {
          values.set(key, value)
        }
      }
      return (state.sharedObjectRegistry = registry)
    }
  }
}

function createRuntimeInitializationApi(state: RuntimeGlobalState): RuntimeInitializationApi {
  return {
    clearRuntimeCompiler() {
      state.compiler = undefined
    },
    // 原始快照、已整理的资源目录和 loader 一起发布；Runtime 不解释快照结构。
    setRuntimeBridge(snapshot, catalog, loader) {
      if (state.records !== undefined) throw new Error('LiteWiki Runtime Bridge is already initialized.')
      const records = catalog.list()
      state.bridge = snapshot
      state.records = records
      state.loader = loader
    }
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
    typeof candidate.readRuntimeRecords === 'function' &&
    typeof candidate.publishRuntimeCompiler === 'function' &&
    typeof candidate.readRuntimeCompiler === 'function' &&
    typeof candidate.readRuntimeLoader === 'function' &&
    typeof candidate.defineSharedObjectKey === 'function' &&
    typeof candidate.getGlobalSharedObjectRegistry === 'function' &&
    typeof candidate.getOrCreateGlobalSharedObjectRegistry === 'function'
  )
}

function isRuntimeInitializationApi(value: unknown): value is RuntimeInitializationApi {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<RuntimeInitializationApi>
  return typeof candidate.setRuntimeBridge === 'function' && typeof candidate.clearRuntimeCompiler === 'function'
}

function isRuntimeCompiler(value: unknown): value is RuntimeCompiler {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    typeof (value as RuntimeCompiler).parse === 'function' &&
    typeof (value as RuntimeCompiler).transform === 'function'
  )
}

function isRuntimeLoader(value: unknown): value is RuntimeModuleLoader {
  if (!value || typeof value !== 'object') return false
  return typeof (value as Partial<RuntimeModuleLoader>).import === 'function'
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
