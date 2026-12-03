import { defineSharedKey, getSharedSingletons } from '@lite-wiki/runtime'
import { resolveObjectURL } from 'node:buffer'
import { expect, test } from 'vitest'
import { createReactModuleSupply } from './module-supply.ts'

test('React 模块 URL 和注册表条目随作用域信号回收', () => {
  const registryKey = defineSharedKey<Record<string, unknown>>('lite-wiki.react-module-registry')
  const registryEntries = () => Object.keys(getSharedSingletons().get(registryKey) ?? {})
  const existing = registryEntries()
  const controller = new AbortController()
  try {
    const { reactModuleUrl, jsxRuntimeModuleUrl } = createReactModuleSupply(controller.signal)
    expect(resolveObjectURL(reactModuleUrl)).toBeDefined()
    expect(resolveObjectURL(jsxRuntimeModuleUrl)).toBeDefined()
    expect(registryEntries()).toHaveLength(existing.length + 1)

    controller.abort()
    expect(resolveObjectURL(reactModuleUrl)).toBeUndefined()
    expect(resolveObjectURL(jsxRuntimeModuleUrl)).toBeUndefined()
    expect(() => createReactModuleSupply(controller.signal)).toThrow(controller.signal.reason)
    expect(registryEntries()).toStrictEqual(existing)
  } finally {
    controller.abort()
  }
})
