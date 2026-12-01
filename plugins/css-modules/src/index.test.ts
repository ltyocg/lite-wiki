import { PluginHost } from '@lite-wiki/core'
import { disposeCssModuleRuntime, ensureCssModuleRuntime } from '@lite-wiki/css-modules/api'
import { defineSharedKey, getSharedSingletons } from '@lite-wiki/runtime'
import { expect, test } from 'vitest'
import { packageManifest } from '../../../scripts/lib/plugin-fixtures.ts'
import { compile as compileCssHandler } from './css-handler.ts'
import cssModulesPlugin from './index.ts'
import { cssModuleRuntimeServiceKeyDescription } from './runtime-css-module.ts'

test('CSS 普通 API、模块自有生命周期和 Core 边界', async () => {
  const singletons = getSharedSingletons()
  const key = defineSharedKey(cssModuleRuntimeServiceKeyDescription)
  const host = new PluginHost()
  host.register(packageManifest('css-modules'), cssModulesPlugin)
  await host.start()
  expect(singletons.has(key), '导入和 Core 激活不创建插件自己的服务').toBe(false)
  const runtime = ensureCssModuleRuntime()
  expect(singletons.get(key), '首次调用注册 CSS Module runtime').toBe(runtime)
  expect(ensureCssModuleRuntime(), '重复调用复用已注册的实例').toBe(runtime)
  await host.stop()
  expect(singletons.has(key), 'Core 停止不清理插件模块的 API 对象').toBe(true)
  const source = compileCssHandler('.root { color: red; }', {
    contentType: 'text/css',
    path: 'Button.module.css',
    purpose: 'entity',
    title: 'Button.module.css'
  })
  expect(source).toMatch(/cssModuleRuntime\.createModule/)
  disposeCssModuleRuntime()
  expect(singletons.has(key)).toBe(false)
})
