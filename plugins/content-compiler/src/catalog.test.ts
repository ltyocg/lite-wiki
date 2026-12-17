import { type PluginResourceBundle, type Resource, ResourceStore } from '@lite-wiki/core'
import { expect, test } from 'vitest'
import { createContentCatalog } from './catalog.ts'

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
    pluginDependencies: [],
    contentModules: providerPath
  },
  moduleAliases: { [`${providerId}/provider`]: providerPath },
  entries: [module(providerPath)]
}

test('启用状态控制内容模块发现，不要求激活入口，也不影响普通模块寻址', () => {
  const store = new ResourceStore([bundle, module('loose-content-modules.js')])
  const catalog = createContentCatalog(store)
  store.subscribe(catalog.update)
  expect(catalog.providers).toStrictEqual({})
  expect(catalog.aliases[`${providerId}/provider`]).toBe(providerPath)
  expect(catalog.runtimeModules.has(providerPath)).toBe(true)

  store.writeBundle(bundle.id, { ...bundle, enabled: true })
  expect(catalog.providers).toStrictEqual({ [providerId]: providerPath })
  store.writeBundle(bundle.id, bundle)
  expect(catalog.providers).toStrictEqual({})
  expect(catalog.aliases[`${providerId}/provider`]).toBe(providerPath)
  expect(catalog.runtimeModules.has(providerPath)).toBe(true)
  store.writeBundle(bundle.id, { ...bundle, enabled: true })
  expect(catalog.providers).toStrictEqual({ [providerId]: providerPath })
})

test('内容模块地址必须实际存在于插件 Bundle', () => {
  expect(() => new ResourceStore([{ ...bundle, moduleAliases: undefined, entries: [] }])).toThrow(
    /Plugin Manifest resource is missing/
  )
})
