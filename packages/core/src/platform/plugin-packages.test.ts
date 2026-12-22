import { createRecordCatalogFrom } from '@lite-wiki/runtime'
import { expect, test } from 'vitest'
import { type DependencyResourceBundle, type PluginResourceBundle, ResourceStore } from '../kernel/resources.ts'
import { createPluginPackageManager } from './plugin-packages.ts'

test('可选依赖可在消费方之后安装、停用和卸载；只在启用组合中拒绝新产生的环', () => {
  const pkg = (id: string, optional: string[]): PluginResourceBundle => ({
    id: `$:/plugins/${id}`,
    title: id,
    bundleType: 'plugin',
    enabled: false,
    readonly: true,
    entries: [],
    manifest: { id, version: '1', pluginDependencies: [], optionalPluginDependencies: optional }
  })
  const store = new ResourceStore([])
  const manager = createPluginPackageManager(store)
  manager.install([pkg('ui', ['addon'])], { enabled: true })
  expect(() => manager.install([pkg('wrong', [])], { enabled: true, expectedId: 'addon' })).toThrow(
    /Expected plugin addon/
  )
  expect(store.revision).toBe(1)
  manager.install([pkg('addon', [])], { enabled: true })
  manager.setEnabled(['addon'], false)
  manager.uninstall('addon')
  manager.install([pkg('addon', ['ui'])])
  const before = store.exportItems()
  expect(() => manager.setEnabled(['addon'], true)).toThrow(/dependency cycle/)
  expect(store.revision).toBe(5)
  expect(store.exportItems()).toEqual(before)
  manager.uninstall('addon')
  expect(store.getBundle('$:/plugins/ui')).toMatchObject({ enabled: true })
})

test('启用状态可以原子修改只读插件，但不能破坏硬依赖或修改包内容', () => {
  const bundle = (id: string, pluginDependencies: string[]): PluginResourceBundle => ({
    id: `$:/plugins/${id}`,
    bundleType: 'plugin',
    readonly: true,
    title: id,
    enabled: true,
    manifest: { id, version: '1', pluginDependencies },
    entries: [
      { id: `$:/plugins/${id}/fixture.txt`, content: { data: id, mimeType: 'text/plain' }, fields: {}, readonly: true }
    ]
  })
  const shared = bundle('shared', [])
  const one = bundle('one', ['shared'])
  const two = bundle('two', ['shared'])
  const store = new ResourceStore([shared, one, two])
  const packages = createPluginPackageManager(store)
  const changes: unknown[] = []
  store.subscribe((event) => changes.push(event))

  expect(() => packages.setEnabled(['one', 'missing'], false)).toThrow('Plugin not installed: missing')
  expect(() => packages.setEnabled(['shared'], false)).toThrow(/dependency is missing or disabled/)
  expect(store.exportItems()).toEqual([shared, one, two])
  expect(changes).toEqual([])
  expect(store.revision).toBe(0)

  packages.setEnabled(['one', 'two'], false)
  expect(changes).toEqual([{ changes: [], bundleIds: [one.id, two.id] }])
  expect(store.exportItems()).toEqual([shared, { ...one, enabled: false }, { ...two, enabled: false }])
  packages.setEnabled(['one', 'two'], false)
  packages.uninstall('not-installed')
  expect(store.revision).toBe(1)
  expect(changes).toHaveLength(1)
  expect(() => store.writeBundle(one.id, one)).toThrow(/Readonly ResourceBundle/)
})

test('同版共享依赖可原子增加入口；版本和别名冲突不改变物理快照或目录', () => {
  const shared = (name: string, version = '1'): DependencyResourceBundle => {
    const id = `$:/dependencies/library/${name}.js`
    return {
      id: '$:/dependencies/library',
      readonly: true,
      bundleType: 'dependency',
      title: 'library',
      version,
      moduleAliases: { [`library/${name}`]: id },
      entries: [
        { id, readonly: true, content: { data: 'export default 1', mimeType: 'application/javascript' }, fields: {} }
      ]
    }
  }
  const bundle = (id: string): PluginResourceBundle => ({
    id: `$:/plugins/${id}`,
    readonly: true,
    title: id,
    bundleType: 'plugin',
    enabled: false,
    entries: [],
    manifest: { id, pluginDependencies: [], version: '1' }
  })
  const first = shared('first')
  const second = shared('second')
  const store = new ResourceStore([first])
  const manager = createPluginPackageManager(store)
  const makeCatalog = () => createRecordCatalogFrom(store.listResources(), store.listBundles())
  const catalogs = [makeCatalog()]
  store.subscribe(() => catalogs.push(makeCatalog()))
  manager.install([bundle('consumer'), second])
  expect(store.revision).toBe(1)
  expect(catalogs).toHaveLength(2)
  expect(catalogs[1].resolve('library/first')?.id).toBe(first.entries[0].id)
  expect(catalogs[1].resolve('library/second')?.id).toBe(second.entries[0].id)

  const before = store.exportItems()
  expect(() => manager.install([bundle('wrong-version'), shared('third', '2')])).toThrow(/Incompatible dependency/)
  const conflict = bundle('conflicting-alias')
  const entry = { ...first.entries[0], id: `${conflict.id}/alias.js` }
  expect(() =>
    manager.install([{ ...conflict, entries: [entry], moduleAliases: { 'library/first': entry.id } }])
  ).toThrow(/Module alias conflict/)
  expect(store.exportItems()).toStrictEqual(before)
  expect(store.revision).toBe(1)
  expect(catalogs).toHaveLength(2)
  expect(makeCatalog().list()).toEqual(catalogs[1].list())
})

test('禁用的包也阻止卸载依赖；最后一次卸载同时清除只读资源、覆盖和别名', () => {
  const providerId = '$:/plugins/provider'
  const id = `${providerId}/lifecycle.js`
  const original = {
    id,
    readonly: true,
    content: { data: 'export default 1', mimeType: 'application/javascript' },
    fields: {}
  }
  const provider: PluginResourceBundle = {
    id: providerId,
    title: 'provider',
    readonly: true,
    bundleType: 'plugin',
    enabled: false,
    manifest: { id: 'provider', pluginDependencies: [], version: '1', activate: id },
    moduleAliases: { provider: id },
    entries: [original]
  }
  const consumer: PluginResourceBundle = {
    id: '$:/plugins/consumer',
    title: 'consumer',
    readonly: true,
    bundleType: 'plugin',
    enabled: false,
    manifest: { id: 'consumer', pluginDependencies: ['provider'], version: '1' },
    entries: []
  }
  const override = { ...original, readonly: false, content: { ...original.content, data: 'export default 2' } }
  const store = new ResourceStore([provider, override])
  const manager = createPluginPackageManager(store)
  const observed: unknown[] = []
  store.subscribe(() => observed.push(store.exportItems()))
  expect(() => manager.install([consumer], { enabled: true })).toThrow(/missing or disabled/)
  expect(store.exportItems()).toStrictEqual([provider, override])
  expect(observed).toHaveLength(0)
  manager.install([consumer])
  expect(() => manager.uninstall('provider')).toThrow('Plugin provider is required by consumer.')
  expect(store.revision).toBe(1)
  expect(observed).toHaveLength(1)
  expect(store.exportItems()).toEqual([provider, override, consumer])

  manager.uninstall('consumer')
  manager.uninstall('provider')
  expect(store.getResourceVersions(id)).toEqual([])
  expect(observed).toHaveLength(3)
  expect(observed.at(-1)).toEqual([])
  const catalog = createRecordCatalogFrom(store.listResources(), store.listBundles())
  expect(catalog.resolve('provider')).toBeNull()
})
