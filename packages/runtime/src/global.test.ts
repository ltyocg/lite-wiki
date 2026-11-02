import { expect, test } from 'vitest'
import { defineSharedKey, getSharedSingletons, runtimeApi } from './global.ts'

test('Runtime Shared Singletons 的类型化 key、全局状态和所有权删除', () => {
  const singletons = getSharedSingletons()
  expect(runtimeApi.getSharedSingletons()).toBe(singletons)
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
