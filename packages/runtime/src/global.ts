import { type ModuleResource, type RuntimeCompiler, runtimeGlobalSymbolDescription } from './bridge.ts'
import type { RuntimeModuleLoader, RuntimeResourceCatalog } from './index.ts'

declare const sharedValue: unique symbol

/** 跨模块共享值的稳定 key。 */
export type SharedKey<T> = string & {
  readonly [sharedValue]: T
}

/** 当前 JavaScript realm 中跨模块副本共享的单例容器。 */
export interface SharedSingletons {
  has<T>(key: SharedKey<T>): boolean

  get<T>(key: SharedKey<T>): T | undefined

  require<T>(key: SharedKey<T>): T

  set<T>(key: SharedKey<T>, value: T): void

  delete<T>(key: SharedKey<T>, expectedValue?: T): boolean
}

/** Runtime API 在当前 realm 中使用的唯一 Symbol.for 描述。 */
export { runtimeGlobalSymbolDescription } from './bridge.ts'

/** Runtime 在当前 realm 中暴露的统一全局协议 API。 */
export type RuntimeApi = {
  /** HTML Store 的原始 StoreItem[] 数据；读取方按自己的资源契约解析。 */
  readStoreItems(): unknown
  readRuntimeRecords(): readonly ModuleResource[]
  publishRuntimeCompiler(compiler: RuntimeCompiler): void
  readRuntimeCompiler(): RuntimeCompiler
  readRuntimeLoader(): RuntimeModuleLoader
  defineSharedKey<T>(id: string): SharedKey<T>
  getSharedSingletons(): SharedSingletons
}

/** Runtime 在 Boot、Compiler 等初始化阶段使用的内部写入 API。 */
export type RuntimeInitializationApi = {
  /** 原始 Store 数据、已整理的资源目录和 loader 一起发布；Runtime 不解释 Store 数据结构。 */
  set(storeItems: unknown, catalog: RuntimeResourceCatalog, loader: RuntimeModuleLoader): void
  clear(): void
}

type RuntimeGlobalState = {
  storeItems?: unknown
  records?: readonly ModuleResource[]
  compiler?: RuntimeCompiler
  loader?: RuntimeModuleLoader
  sharedSingletons?: SharedSingletons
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
    readStoreItems() {
      const storeItems = state.storeItems
      if (state.records === undefined) throw new Error('LiteWiki Runtime is not initialized yet.')
      return storeItems
    },
    readRuntimeRecords() {
      if (!state.loader) throw new Error('LiteWiki Runtime is not initialized yet.')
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
    defineSharedKey<T>(id: string): SharedKey<T> {
      if (!id.trim()) throw new Error('Shared key cannot be empty.')
      return id as SharedKey<T>
    },
    getSharedSingletons() {
      if (state.sharedSingletons) return state.sharedSingletons

      const values = new Map<string, unknown>()
      const singletons: SharedSingletons = {
        delete<T>(key: SharedKey<T>, expectedValue?: T): boolean {
          if (!values.has(key)) return false
          if (arguments.length > 1 && values.get(key) !== expectedValue) return false
          return values.delete(key)
        },
        get<T>(key: SharedKey<T>): T | undefined {
          return values.get(key) as T | undefined
        },
        has<T>(key: SharedKey<T>): boolean {
          return values.has(key)
        },
        require<T>(key: SharedKey<T>): T {
          const value = values.get(key)
          if (value === undefined) throw new Error(`Shared value not found: ${key}`)
          return value as T
        },
        set<T>(key: SharedKey<T>, value: T): void {
          values.set(key, value)
        }
      }
      return (state.sharedSingletons = singletons)
    }
  }
}

function createRuntimeInitializationApi(state: RuntimeGlobalState): RuntimeInitializationApi {
  return {
    clear() {
      state.compiler = undefined
    },
    set(storeItems, catalog, loader) {
      if (state.records !== undefined) throw new Error('LiteWiki Runtime is already initialized.')
      const records = catalog.list()
      state.storeItems = storeItems
      state.records = records
      state.loader = loader
    }
  }
}

export function defineSharedKey<T>(id: string): SharedKey<T> {
  return runtimeApi.defineSharedKey(id)
}

export function getSharedSingletons(): SharedSingletons {
  return runtimeApi.getSharedSingletons()
}

function isRuntimeApi(value: unknown): value is RuntimeApi {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<RuntimeApi>
  return (
    typeof candidate.readStoreItems === 'function' &&
    typeof candidate.readRuntimeRecords === 'function' &&
    typeof candidate.publishRuntimeCompiler === 'function' &&
    typeof candidate.readRuntimeCompiler === 'function' &&
    typeof candidate.readRuntimeLoader === 'function' &&
    typeof candidate.defineSharedKey === 'function' &&
    typeof candidate.getSharedSingletons === 'function'
  )
}

function isRuntimeInitializationApi(value: unknown): value is RuntimeInitializationApi {
  if (!value || typeof value !== 'object') return false
  return (
    typeof (value as Partial<RuntimeInitializationApi>).set === 'function' &&
    typeof (value as Partial<RuntimeInitializationApi>).clear === 'function'
  )
}

function isRuntimeCompiler(value: unknown): value is RuntimeCompiler {
  return Boolean(value) && typeof value === 'object' && typeof (value as RuntimeCompiler).transform === 'function'
}

function isRuntimeLoader(value: unknown): value is RuntimeModuleLoader {
  if (!value || typeof value !== 'object') return false
  return typeof (value as Partial<RuntimeModuleLoader>).import === 'function'
}

function getGlobalRecord(): Record<PropertyKey, unknown> {
  return globalThis as Record<PropertyKey, unknown>
}
