import type { PluginActivationContext } from '@lite-wiki/core'
import { defineSharedKey, getSharedSingletons } from '@lite-wiki/runtime'
import { assert, expect, test } from 'vitest'
import cssModulesActivation from './activate.ts'
import provideContentModules, { cssModuleRuntimeServiceKeyDescription } from './content-modules.ts'

test('CSS Modules 编译器不接管没有 .module.css 后缀的 CSS 文件', () => {
  for (const path of ['Button.css', 'Button.module.css.bak']) {
    expect(provideContentModules({ kind: 'compiler', contentType: 'text/css', path }, undefined)).toBeNull()
  }
})

test('CSS Modules 插件激活时注册运行时，停止时注销', async () => {
  const singletons = getSharedSingletons()
  const key = defineSharedKey(cssModuleRuntimeServiceKeyDescription)
  const controller = new AbortController()
  const contentType = 'text/css'
  const path = 'Button.module.css'
  const compile = provideContentModules({ kind: 'compiler', contentType, path }, undefined)
  assert(typeof compile === 'function')
  const source = await compile('.root { color: red; }', {
    contentType,
    path,
    purpose: 'entity',
    title: path
  })
  expect(source).toMatch(/cssModuleRuntime\.createModule/)
  expect(singletons.has(key), '导入与编译都不注册运行时').toBe(false)

  try {
    await cssModulesActivation.activate?.({ signal: controller.signal } as PluginActivationContext)
    expect(singletons.has(key)).toBe(true)
  } finally {
    controller.abort()
  }
  expect(singletons.has(key)).toBe(false)
})
