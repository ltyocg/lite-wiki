import { defineCapability } from './plugin-types.ts'

declare const sharedObjectValue: unique symbol

/**
 * 跨模块共享对象的稳定 key。
 *
 * key 在运行时就是字符串，因此动态生成的 ES Module wrapper 不需要
 * import 任意应用模块，也能通过同一个 key 读取对象。
 */
export type SharedObjectKey<T> = string & {
  readonly [sharedObjectValue]: T
}

/** 创建一个类型化的共享对象 key。 */
export function defineSharedObjectKey<T>(id: string): SharedObjectKey<T> {
  if (!id.trim()) throw new Error('共享对象 key 不能为空。')
  return id as SharedObjectKey<T>
}

/** 当前 JavaScript realm 中共享对象注册表的实现。 */
export interface SharedObjectRegistry {
  /** 判断 key 是否已有对象。 */
  has<T>(key: SharedObjectKey<T>): boolean
  /** 获取对象；不存在时返回 undefined。 */
  get<T>(key: SharedObjectKey<T>): T | undefined
  /** 获取对象；不存在时抛出明确错误。 */
  require<T>(key: SharedObjectKey<T>): T
  /** 写入或替换对象。 */
  set<T>(key: SharedObjectKey<T>, value: T): void
  /** 删除对象；提供 expectedValue 时只删除仍由当前调用方拥有的对象。 */
  delete<T>(key: SharedObjectKey<T>, expectedValue?: T): boolean
}

/** Plugin Host 注入的共享对象能力。 */
export const sharedObjectRegistryCapability = defineCapability<SharedObjectRegistry>('lite-wiki.shared-object-registry')

/**
 * 动态模块寻找共享对象注册表时使用的 Symbol.for 描述。
 *
 * 这是内核与动态模块之间的最小稳定桥接协议；普通插件代码不应直接使用它。
 */
export const sharedObjectRegistryGlobalSymbolDescription = 'lite-wiki.shared-object-registry'

/** 创建一个不自动安装到 globalThis 的独立 registry，便于测试和非浏览器宿主使用。 */
export function createSharedObjectRegistry(): SharedObjectRegistry {
  const values = new Map<string, unknown>()
  return {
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
}

/** 把 registry 安装到当前 realm 的 globalThis 桥接点。 */
export function installGlobalSharedObjectRegistry(registry: SharedObjectRegistry): void {
  const globalRecord = getGlobalRecord()
  const symbol = getGlobalSharedObjectSymbol()
  const existing = globalRecord[symbol]
  if (existing !== undefined && existing !== registry) {
    throw new Error('LiteWiki 共享对象注册表已经由另一个实例接管当前 realm。')
  }
  globalRecord[symbol] = registry
}

/** 获取当前 realm 已安装的 registry。 */
export function getGlobalSharedObjectRegistry(): SharedObjectRegistry {
  const registry = getGlobalRecord()[getGlobalSharedObjectSymbol()]
  if (!isSharedObjectRegistry(registry)) throw new Error('LiteWiki 共享对象注册表尚未初始化。')
  return registry
}

/** 获取或创建当前 realm 的 registry，并保证动态模块可以读取同一实例。 */
export function getOrCreateGlobalSharedObjectRegistry(): SharedObjectRegistry {
  const globalRecord = getGlobalRecord()
  const symbol = getGlobalSharedObjectSymbol()
  const existing = globalRecord[symbol]
  if (isSharedObjectRegistry(existing)) return existing

  const registry = createSharedObjectRegistry()
  globalRecord[symbol] = registry
  return registry
}

function getGlobalSharedObjectSymbol(): symbol {
  return Symbol.for(sharedObjectRegistryGlobalSymbolDescription)
}

function getGlobalRecord(): Record<PropertyKey, unknown> {
  return globalThis as Record<PropertyKey, unknown>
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
