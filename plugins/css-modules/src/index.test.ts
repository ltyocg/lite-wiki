import { PluginHost } from '@lite-wiki/core'
import { defineSharedKey, getSharedSingletons } from '@lite-wiki/runtime'
import { expect, test } from 'vitest'
import { packageManifest } from '../../../scripts/lib/plugin-fixtures.ts'
import { compile as compileCssHandler } from './css-handler.ts'
import cssModulesPlugin from './index.ts'
import { cssModuleRuntimeServiceKeyDescription } from './runtime-css-module.ts'

test('CSS Modules 插件激活时注册运行时，停止时注销', async () => {
  const singletons = getSharedSingletons()
  const key = defineSharedKey(cssModuleRuntimeServiceKeyDescription)
  const host = new PluginHost()
  host.register(packageManifest('css-modules'), () => cssModulesPlugin)
  const source = compileCssHandler('.root { color: red; }', {
    contentType: 'text/css',
    path: 'Button.module.css',
    purpose: 'entity',
    title: 'Button.module.css'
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
