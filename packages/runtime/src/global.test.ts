import { expect, test } from 'vitest'
import { defineSharedKey, getRuntimeApi, getRuntimeInitializationApi, getSharedSingletons } from './global.ts'

test('声明共享 key 不发布全局桥接，首次访问后不同副本复用同一对 API', async () => {
  const key = defineSharedKey('test.lazy')
  expect(key).toBe('test.lazy')
  const symbol = Symbol.for('lite-wiki.runtime')
  expect(Object.hasOwn(globalThis, symbol)).toBe(false)
  const initialization = getRuntimeInitializationApi()
  const api = getRuntimeApi()
  expect(Reflect.get(globalThis, symbol)).toBe(api)
  const copyPath = './global.ts?copy'
  const copy = await import(copyPath)
  expect(copy.getRuntimeApi()).toBe(api)
  expect(copy.getRuntimeInitializationApi()).toBe(initialization)
})

test('Runtime Shared Singletons 的类型化 key、全局状态和所有权删除', () => {
  const singletons = getSharedSingletons()
  expect(getRuntimeApi().getSharedSingletons()).toBe(singletons)
  const valueKey = defineSharedKey<{ value: number }>('test.shared-object')
  const value = { value: 42 }

  expect(singletons.has(valueKey)).toBe(false)
  expect(singletons.get(valueKey)).toBe(undefined)
  expect(() => singletons.require(valueKey)).toThrow(/Shared value not found/)
  singletons.set(valueKey, value)
  expect(singletons.has(valueKey)).toBe(true)
  expect(singletons.get(valueKey)).toBe(value)
  expect(singletons.require(valueKey)).toBe(value)
  expect(singletons.delete(valueKey, { value: 42 })).toBe(false)
  expect(singletons.delete(valueKey, value)).toBe(true)
  expect(singletons.has(valueKey)).toBe(false)

  expect(getSharedSingletons()).toBe(singletons)
})
