import { expect, test } from 'vitest'
import { createPluginManifest } from '../../../../scripts/lib/plugin-fixtures.ts'
import { assertPluginManifest, collectRequiredPlugins, planPluginActivation } from './plugin-manifest.ts'

test('Plugin Manifest 必须提供无重复的直接插件 ID 数组', () => {
  const manifest = createPluginManifest('plugin-a', { pluginDependencies: ['@scope/plugin-b'] })
  expect(() => assertPluginManifest(manifest)).not.toThrow()
  expect(() => assertPluginManifest({ ...manifest, pluginDependencies: undefined })).toThrow(/must be an array/)
  expect(() => assertPluginManifest({ ...manifest, pluginDependencies: ['INVALID'] })).toThrow(/Invalid plugin ID/)
  expect(() => assertPluginManifest({ ...manifest, pluginDependencies: ['plugin-b', 'plugin-b'] })).toThrow(
    /Duplicate Plugin dependency: plugin-a -> plugin-b/
  )
})

test('可选依赖不进入硬依赖闭包，仅在已选组合中约束顺序', () => {
  const consumer = createPluginManifest('a-ui', {
    pluginDependencies: ['base'],
    optionalPluginDependencies: ['z-addon']
  })
  const base = createPluginManifest('base')
  const addon = createPluginManifest('z-addon')
  const available = [consumer, base, addon]
  const selected = collectRequiredPlugins(available, ['a-ui'])
  expect(selected).toEqual([base, consumer])
  expect(planPluginActivation(selected)).toEqual([base, consumer])
  expect(planPluginActivation(available)).toEqual([base, addon, consumer])
  expect(() => planPluginActivation([{ ...addon, optionalPluginDependencies: ['a-ui'] }, consumer, base])).toThrow(
    /cycle: a-ui -> z-addon -> a-ui/
  )
  for (const optionalPluginDependencies of [null, 'z-addon', ['bad-ID'], ['base'], ['a-ui'], ['z-addon', 'z-addon']]) {
    expect(() => assertPluginManifest({ ...consumer, optionalPluginDependencies })).toThrow()
  }
})

test.each(['html', 'contentModules', 'ui'] as const)('%s 入口地址必须在插件自己的命名空间', (extension) => {
  expect(() =>
    assertPluginManifest(createPluginManifest('plugin-a', { [extension]: `$:/plugins/plugin-a/${extension}.js` }))
  ).not.toThrow()
  expect(() =>
    assertPluginManifest(createPluginManifest('plugin-a', { [extension]: `$:/plugins/plugin-b/${extension}.js` }))
  ).toThrow(/outside its namespace/)
})

const libraryManifest = { id: 'library', version: '1', pluginDependencies: [] }

test('激活入口可省略，声明时必须使用约定地址', () => {
  const manifest = libraryManifest
  expect(() => assertPluginManifest(manifest)).not.toThrow()
  for (const path of ['lifecycle.js', 'lifecycle.ts']) {
    expect(() => assertPluginManifest({ ...manifest, activate: `$:/plugins/library/${path}` })).not.toThrow()
  }
  expect(() => assertPluginManifest({ ...manifest, activate: '$:/plugins/other/lifecycle.js' })).toThrow(
    /outside its namespace/
  )
  expect(() => assertPluginManifest({ ...manifest, activate: '$:/plugins/library/activate.js' })).toThrow(
    'Invalid Plugin Manifest lifecycle entry'
  )
})

test.each(['entry', 'prepare'])('拒绝不支持的 Manifest 字段 %s', (field) => {
  expect(() => assertPluginManifest({ ...libraryManifest, [field]: '$:/plugins/library/index.js' })).toThrow(
    `Unsupported Plugin Manifest field ${field}: library`
  )
})

test('Worker 的启动脚本及私有模块必须是包内不同的 JavaScript 资源', () => {
  const manifest = createPluginManifest('consumer')
  const entry = '$:/plugins/consumer/thread.js'
  expect(() => assertPluginManifest({ ...manifest, worker: { entry, modules: [] } })).not.toThrow()
  for (const worker of [
    entry,
    { entry },
    { entry, modules: [entry] },
    { entry: manifest.activate, modules: [] },
    { entry, modules: ['$:/plugins/other/module.js'] },
    { entry, modules: ['$:/plugins/consumer/raw.ts'] }
  ]) {
    expect(() => assertPluginManifest({ ...manifest, worker })).toThrow()
  }
})
