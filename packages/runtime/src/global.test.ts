import { expect, test } from 'vitest'
import { defineSharedObjectKey, getOrCreateGlobalSharedObjectRegistry, runtimeApi } from './global.ts'

test('Runtime Shared Object Registry 的类型化 key、全局状态和所有权删除', () => {
  const registry = getOrCreateGlobalSharedObjectRegistry()
  expect(runtimeApi.getOrCreateGlobalSharedObjectRegistry()).toBe(registry)
  const valueKey = defineSharedObjectKey<{ value: number }>('test.shared-object')
  const value = { value: 42 }

  expect(registry.has(valueKey)).toBe(false)
  expect(registry.get(valueKey)).toBe(undefined)
  expect(() => registry.require(valueKey)).toThrow(/Shared object not found/)
  registry.set(valueKey, value)
  expect(registry.has(valueKey)).toBe(true)
  expect(registry.get(valueKey)).toBe(value)
  expect(registry.require(valueKey)).toBe(value)
  expect(registry.delete(valueKey, { value: 42 })).toBe(false)
  expect(registry.delete(valueKey, value)).toBe(true)
  expect(registry.has(valueKey)).toBe(false)

  expect(getOrCreateGlobalSharedObjectRegistry()).toBe(registry)
})
