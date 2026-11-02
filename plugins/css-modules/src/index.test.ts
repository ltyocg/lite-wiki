import { PluginHost } from '@lite-wiki/core'
import { cssModuleServices, disposeCssModuleRuntime, getCssModuleRuntime } from '@lite-wiki/css-modules/api'
import { defineSharedObjectKey, getOrCreateGlobalSharedObjectRegistry } from '@lite-wiki/runtime'
import { expect, test } from 'vitest'
import { packageManifest } from '../../../scripts/lib/plugin-fixtures.ts'
import cssModulesPlugin from './index.ts'
import { cssModuleRuntimeServiceKeyDescription } from './runtime-css-module.ts'

test('CSS 普通 API、模块自有生命周期和 Core 边界', async () => {
  const registry = getOrCreateGlobalSharedObjectRegistry()
  const key = defineSharedObjectKey(cssModuleRuntimeServiceKeyDescription)
  const host = new PluginHost()
  host.register(packageManifest('css-modules'), cssModulesPlugin)
  await host.start()
  expect(registry.has(key), '导入和 Core 激活不创建插件自己的服务').toBe(false)
  const runtime = getCssModuleRuntime()
  expect(getCssModuleRuntime(), '普通插件 API 自己管理单例').toBe(runtime)
  await host.stop()
  expect(registry.has(key), 'Core 停止不清理插件模块的 API 对象').toBe(true)
  const source = cssModuleServices.createRuntimeModuleSource('.root { color: red; }', 'Button.module.css')
  expect(source).toMatch(/cssModuleRuntime\.createModule/)
  disposeCssModuleRuntime()
  expect(registry.has(key)).toBe(false)
})
