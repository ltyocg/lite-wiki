import { getOrCreateGlobalSharedObjectRegistry, sharedObjectRegistryCapability } from '@lite-wiki/core'
import cssModulesPlugin, { type CssModuleServices, cssModuleServicesContributionKey } from '@lite-wiki/css-modules'
import assert from 'node:assert/strict'
import { PluginHost } from '../packages/core/src/kernel/plugin-host.ts'
import { bindCapability } from '../packages/core/src/kernel/plugin-types.ts'

const host = new PluginHost({
  capabilities: [bindCapability(sharedObjectRegistryCapability, getOrCreateGlobalSharedObjectRegistry())],
})
host.register(cssModulesPlugin)
await host.start()

const services = host.contributions.get<CssModuleServices>(cssModuleServicesContributionKey)
assert.ok(services)

const runtimeSource = services.createRuntimeModuleSource('.root { color: red; }', 'Button.module.css')
assert.match(runtimeSource, /lite-wiki\.css-modules\.runtime/)
assert.match(runtimeSource, /runtime\.createModule/)
assert.match(runtimeSource, /\.root \{ color: red; \}/)

await host.stop()
assert.equal(host.contributions.get(cssModuleServicesContributionKey), undefined)

console.log('CSS Module 插件服务贡献、运行时模块生成和生命周期清理测试通过。')
