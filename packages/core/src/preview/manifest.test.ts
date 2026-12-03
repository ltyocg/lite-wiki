import { type PluginResourceBundle, type Resource, ResourceStore } from '@lite-wiki/core'
import { expect, test } from 'vitest'
import { collectContentModuleProviders, collectPreviewWorkerModuleIds } from './manifest.ts'

const providerId = '@scope/owner'
const providerPath = `$:/plugins/${providerId}/content-modules.js`
const module = (id: string): Resource => ({ id, content: { mimeType: 'application/javascript', data: '' }, fields: {} })
const bundle: PluginResourceBundle = {
  id: `$:/plugins/${providerId}`,
  bundleType: 'plugin',
  enabled: false,
  title: providerId,
  manifest: {
    id: providerId,
    version: 'test',
    entry: `$:/plugins/${providerId}/index.js`,
    pluginDependencies: [],
    contentModules: providerPath
  },
  entries: [module(`$:/plugins/${providerId}/index.js`), module(providerPath)]
}

test('按 Manifest 精确收集内容模块提供者，不要求插件激活', () => {
  const store = new ResourceStore([bundle, module('loose-content-modules.js')])
  expect(collectContentModuleProviders(store)).toStrictEqual({ [providerId]: providerPath })
  expect(collectPreviewWorkerModuleIds(store)).toStrictEqual(new Set([providerPath]))
})

test('内容模块地址必须实际存在于插件 Bundle', () => {
  expect(() => new ResourceStore([{ ...bundle, entries: bundle.entries.slice(0, 1) }])).toThrow(
    /Plugin Manifest resource is missing/
  )
})
