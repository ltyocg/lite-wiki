import { PluginHost } from '@lite-wiki/core'
import { defineSharedKey, getSharedSingletons } from '@lite-wiki/runtime'
import { assert, expect, test } from 'vitest'
import { packageManifest } from '../../../scripts/lib/plugin-fixtures.ts'
import provideContentModules, { cssModuleRuntimeServiceKeyDescription } from './content-modules.ts'
import cssModulesPlugin from './index.ts'

test('CSS Modules 编译器不接管没有 .module.css 后缀的 CSS 文件', () => {
  for (const path of ['Button.css', 'Button.module.css.bak']) {
    expect(provideContentModules({ kind: 'compiler', contentType: 'text/css', path }, undefined)).toBeNull()
  }
})

test('CSS Modules 插件激活时注册运行时，停止时注销', async () => {
  const singletons = getSharedSingletons()
  const key = defineSharedKey(cssModuleRuntimeServiceKeyDescription)
  const host = new PluginHost()
  host.register(packageManifest('css-modules'), () => cssModulesPlugin)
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
    await host.start()
    expect(singletons.has(key)).toBe(true)
  } finally {
    await host.stop()
  }
  expect(singletons.has(key)).toBe(false)
})
