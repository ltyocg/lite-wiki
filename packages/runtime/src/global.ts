import {
  isJavaScriptMimeType,
  type ModuleResource,
  type RuntimeCompiler,
  runtimeCompilerResourceId,
  runtimeGlobalSymbolDescription
} from './bridge.ts'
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
  readRuntimeCompiler(catalog?: RuntimeResourceCatalog): RuntimeCompiler
  readRuntimeLoader(): RuntimeModuleLoader
  defineSharedKey<T>(id: string): SharedKey<T>
  getSharedSingletons(): SharedSingletons
}

/** Runtime 在 Boot、Compiler 等初始化阶段使用的内部写入 API。 */
export type RuntimeInitializationApi = {
  /** 原始 Store 数据、已整理的资源目录和 loader 一起发布；Runtime 不解释 Store 数据结构。 */
  set(storeItems: unknown, catalog: RuntimeResourceCatalog, loader: RuntimeModuleLoader): void
  clear(): void
  releaseStoreItems?(): void
}

type RuntimeGlobalState = {
  storeItems?: unknown
  initialized?: boolean
  compiler?: RuntimeCompiler
  loader?: RuntimeModuleLoader
  sharedSingletons?: SharedSingletons
}

const runtimeInitializationGlobalSymbolDescription = 'lite-wiki.runtime.initialization'

let runtimeApis: ReturnType<typeof initializeRuntimeApis> | undefined

/** 只有宿主或模块实际使用桥接时才发布它，导入目录工具不访问全局状态。 */
export function getRuntimeApi(): RuntimeApi {
  return (runtimeApis ??= initializeRuntimeApis()).global
}

/** Runtime 在初始化阶段使用的内部写入 API，不属于公共全局 API。 */
export function getRuntimeInitializationApi(): RuntimeInitializationApi {
  return (runtimeApis ??= initializeRuntimeApis()).initialization
}

function initializeRuntimeApis(): {
  global: RuntimeApi
  initialization: RuntimeInitializationApi
} {
  const globalRecord = globalThis as Record<PropertyKey, unknown>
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
      if (!state.initialized) throw new Error('LiteWiki Runtime is not initialized yet.')
      return storeItems
    },
    readRuntimeRecords() {
      if (!state.loader) throw new Error('LiteWiki Runtime is not initialized yet.')
      return state.loader.catalog.list()
    },
    publishRuntimeCompiler(compiler) {
      if (state.compiler !== undefined) throw new Error('LiteWiki Runtime Compiler is already initialized.')
      if (!isRuntimeCompiler(compiler)) throw new Error('Invalid LiteWiki Runtime Compiler.')
      state.compiler = compiler
    },
    readRuntimeCompiler(catalog = state.loader?.catalog) {
      if (!state.compiler && catalog) {
        // 源码可能是预编译模块的同步依赖。自包含 IIFE 可在首次需要时直接发布编译器。
        const record = catalog.read(runtimeCompilerResourceId)
        if (!record || !isJavaScriptMimeType(record.content.mimeType))
          throw new Error(`LiteWiki Runtime Compiler not found: ${runtimeCompilerResourceId}`)
        try {
          new Function(record.content.data)()
        } catch (cause) {
          state.compiler = undefined
          throw new Error(`Failed to load LiteWiki Runtime Compiler: ${runtimeCompilerResourceId}`, { cause })
        }
        if (!state.compiler)
          throw new Error(`LiteWiki Runtime Compiler is not registered: ${runtimeCompilerResourceId}`)
      }
      if (!state.compiler) throw new Error('LiteWiki Runtime Compiler is not initialized yet.')
      return state.compiler
    },
    readRuntimeLoader() {
      const loader = state.loader
      if (!isRuntimeLoader(loader)) throw new Error('LiteWiki Runtime Loader is not initialized yet.')
      return loader
    },
    defineSharedKey,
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
    releaseStoreItems() {
      state.storeItems = undefined
    },
    set(storeItems, _catalog, loader) {
      if (state.initialized) throw new Error('LiteWiki Runtime is already initialized.')
      state.storeItems = storeItems
      state.initialized = true
      state.loader = loader
    }
  }
}

export function defineSharedKey<T>(id: string): SharedKey<T> {
  if (!id.trim()) throw new Error('Shared key cannot be empty.')
  return id as SharedKey<T>
}

export function getSharedSingletons(): SharedSingletons {
  return getRuntimeApi().getSharedSingletons()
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
