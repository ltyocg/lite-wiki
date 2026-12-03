import { expect, test } from 'vitest'
import { createPluginManifest } from '../../../../scripts/lib/plugin-fixtures.ts'
import { assertPluginManifest, requireApplicationUI } from './manifest.ts'

test('Plugin Manifest 必须提供无重复的直接插件 ID 数组', () => {
  const manifest = createPluginManifest('plugin-a', { pluginDependencies: ['@scope/plugin-b'] })
  expect(() => assertPluginManifest(manifest)).not.toThrow()
  expect(() => assertPluginManifest({ ...manifest, pluginDependencies: undefined })).toThrow(/must be an array/)
  expect(() => assertPluginManifest({ ...manifest, pluginDependencies: ['INVALID'] })).toThrow(/Invalid plugin ID/)
  expect(() => assertPluginManifest({ ...manifest, pluginDependencies: ['plugin-b', 'plugin-b'] })).toThrow(
    /Duplicate Plugin dependency: plugin-a -> plugin-b/
  )
})

test.each(['html', 'contentModules', 'ui'] as const)('%s 入口地址必须在插件自己的命名空间', (extension) => {
  expect(() =>
    assertPluginManifest(createPluginManifest('plugin-a', { [extension]: `$:/plugins/plugin-a/${extension}.js` }))
  ).not.toThrow()
  expect(() =>
    assertPluginManifest(createPluginManifest('plugin-a', { [extension]: `$:/plugins/plugin-b/${extension}.js` }))
  ).toThrow(/outside its namespace/)
})

test('激活入口可省略，声明时必须是插件根目录的 index 模块', () => {
  const manifest = { id: 'library', version: '1', pluginDependencies: [] }
  expect(() => assertPluginManifest(manifest)).not.toThrow()
  expect(() => assertPluginManifest({ ...manifest, entry: '$:/plugins/library/index.tsx' })).not.toThrow()
  expect(() => assertPluginManifest({ ...manifest, entry: '$:/plugins/other/index.js' })).toThrow(
    /outside its namespace/
  )
  expect(() => assertPluginManifest({ ...manifest, entry: '$:/plugins/library/ui/index.js' })).toThrow(
    /entry must be index/
  )
})

test('应用组合从 Manifest 选择唯一的主界面入口', () => {
  const library = createPluginManifest('library')
  const one = createPluginManifest('one', { ui: '$:/plugins/one/ui.js' })
  const two = createPluginManifest('two', { ui: '$:/plugins/two/ui/index.tsx' })
  expect(requireApplicationUI([library, one])).toEqual({ pluginId: 'one', entry: one.ui })
  expect(() => requireApplicationUI([library])).toThrow('Expected exactly one Application UI, found: 0')
  expect(() => requireApplicationUI([one, two])).toThrow('Expected exactly one Application UI, found: 2')
})
