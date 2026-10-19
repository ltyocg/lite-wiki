import cssModulesPlugin, { cssModuleRuntimeServiceKeyDescription } from '@lite-wiki/css-modules'
import { cssModuleServices } from '@lite-wiki/css-modules/api'
import { defineSharedObjectKey, getOrCreateGlobalSharedObjectRegistry } from '@lite-wiki/runtime'
import assert from 'node:assert/strict'
import { PluginHost } from '../packages/core/src/kernel/plugin-host.ts'

const sharedObjects = getOrCreateGlobalSharedObjectRegistry()
const host = new PluginHost({ capabilities: [] })
host.register(cssModulesPlugin)
await host.start()

const runtimeKey = defineSharedObjectKey<unknown>(cssModuleRuntimeServiceKeyDescription)
assert.equal(sharedObjects.has(runtimeKey), true)

const runtimeSource = cssModuleServices.createRuntimeModuleSource('.root { color: red; }', 'Button.module.css')
assert.match(runtimeSource, /lite-wiki\.css-modules\.runtime/)
assert.match(runtimeSource, /cssModuleRuntime\.createModule/)
assert.match(runtimeSource, /Symbol\.for\("lite-wiki\.runtime"\)/)
assert.match(runtimeSource, /\.root \{ color: red; \}/)

await host.stop()
assert.equal(sharedObjects.has(runtimeKey), false)

console.log('CSS Module 插件公开 API、运行时模块生成和生命周期清理测试通过。')
