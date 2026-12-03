import { expect, test } from 'vitest'
import { createPluginManifest } from '../../../../scripts/lib/plugin-fixtures.ts'
import { assertPluginManifest } from './manifest.ts'

test('Plugin Manifest 必须提供无重复的直接插件 ID 数组', () => {
  const manifest = createPluginManifest('plugin-a', { pluginDependencies: ['@scope/plugin-b'] })
  expect(() => assertPluginManifest(manifest)).not.toThrow()
  expect(() => assertPluginManifest({ ...manifest, pluginDependencies: undefined })).toThrow(/must be an array/)
  expect(() => assertPluginManifest({ ...manifest, pluginDependencies: ['INVALID'] })).toThrow(/Invalid plugin ID/)
  expect(() => assertPluginManifest({ ...manifest, pluginDependencies: ['plugin-b', 'plugin-b'] })).toThrow(
    /Duplicate Plugin dependency: plugin-a -> plugin-b/
  )
})

test('内容模块地址必须在插件自己的命名空间', () => {
  expect(() =>
    assertPluginManifest(createPluginManifest('plugin-a', { contentModules: '$:/plugins/plugin-a/content-modules.js' }))
  ).not.toThrow()
  expect(() =>
    assertPluginManifest(createPluginManifest('plugin-a', { contentModules: '$:/plugins/plugin-b/content-modules.js' }))
  ).toThrow(/outside its namespace/)
})
