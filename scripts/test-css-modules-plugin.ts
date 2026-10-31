import { PluginHost } from '@lite-wiki/core'
import cssModulesPlugin from '@lite-wiki/css-modules'
import { cssModuleServices, disposeCssModuleRuntime, getCssModuleRuntime } from '@lite-wiki/css-modules/api'
import { defineSharedObjectKey, getOrCreateGlobalSharedObjectRegistry } from '@lite-wiki/runtime'
import assert from 'node:assert/strict'
import { cssModuleRuntimeServiceKeyDescription } from '../plugins/css-modules/src/runtime-css-module.ts'
import { packageManifest } from './lib/plugin-fixtures.ts'

const registry = getOrCreateGlobalSharedObjectRegistry()
const key = defineSharedObjectKey(cssModuleRuntimeServiceKeyDescription)
const host = new PluginHost()
host.register(packageManifest('css-modules'), cssModulesPlugin)
await host.start()
assert.equal(registry.has(key), false, '导入和 Core 激活不创建插件自己的服务')
const runtime = getCssModuleRuntime()
assert.equal(getCssModuleRuntime(), runtime, '普通插件 API 自己管理单例')
await host.stop()
assert.equal(registry.has(key), true, 'Core 停止不清理插件模块的 API 对象')
const source = cssModuleServices.createRuntimeModuleSource('.root { color: red; }', 'Button.module.css')
assert.match(source, /cssModuleRuntime\.createModule/)
disposeCssModuleRuntime()
assert.equal(registry.has(key), false)
console.log('CSS 普通 API、模块自有生命周期和 Core 边界测试通过。')
