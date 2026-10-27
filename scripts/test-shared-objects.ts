import { defineSharedObjectKey, getOrCreateGlobalSharedObjectRegistry, runtimeApi } from '@lite-wiki/runtime'
import assert from 'node:assert/strict'

const registry = getOrCreateGlobalSharedObjectRegistry()
assert.equal(runtimeApi.getOrCreateGlobalSharedObjectRegistry(), registry)
const valueKey = defineSharedObjectKey<{ value: number }>('test.shared-object')
const value = { value: 42 }

assert.equal(registry.has(valueKey), false)
assert.equal(registry.get(valueKey), undefined)
assert.throws(() => registry.require(valueKey), /Shared object not found/)
registry.set(valueKey, value)
assert.equal(registry.has(valueKey), true)
assert.equal(registry.get(valueKey), value)
assert.equal(registry.require(valueKey), value)
assert.equal(registry.delete(valueKey, { value: 42 }), false)
assert.equal(registry.delete(valueKey, value), true)
assert.equal(registry.has(valueKey), false)

assert.equal(getOrCreateGlobalSharedObjectRegistry(), registry)

console.log('Runtime Shared Object Registry 的类型化 key、全局状态和所有权删除测试通过。')
