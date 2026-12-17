import { expect, test, vi } from 'vitest'
import { createPluginManifest } from '../../../../scripts/lib/plugin-fixtures.ts'
import { type PluginResourceBundle, ResourceStore } from '../kernel/resources.ts'
import { createPluginPackageManager, planApplicationUIChoices } from './plugins.ts'

test('应用组合必须提供主界面，但可以提供多个待选入口', () => {
  const library = createPluginManifest('library')
  const one = createPluginManifest('one', { ui: '$:/plugins/one/ui.js' })
  const two = createPluginManifest('two', { ui: '$:/plugins/two/ui/index.tsx' })
  expect(planApplicationUIChoices([library, one])).toEqual([{ pluginId: 'one', entry: one.ui }])
  expect(() => planApplicationUIChoices([library])).toThrow('Expected at least one enabled Application UI.')
  expect(planApplicationUIChoices([library, one, two])).toEqual([
    { pluginId: 'one', entry: one.ui },
    { pluginId: 'two', entry: two.ui }
  ])
})

test('不会提供使其他启用插件缺失硬依赖的主界面选项', () => {
  const one = createPluginManifest('one', { ui: '$:/plugins/one/ui.js' })
  const two = createPluginManifest('two', { ui: '$:/plugins/two/ui.js' })
  const library = createPluginManifest('library', { pluginDependencies: ['one'] })
  expect(planApplicationUIChoices([library, one, two])).toEqual([
    { pluginId: 'one', entry: one.ui },
    { pluginId: 'two', entry: two.ui, unavailableReason: 'Plugin dependency is missing or disabled: library -> one' }
  ])
  expect(() => planApplicationUIChoices([{ ...library, pluginDependencies: ['one', 'two'] }, one, two])).toThrow(
    'No Application UI can be enabled on its own'
  )
})

function pluginBundle(
  id: string,
  options: { ui?: boolean; enabled?: boolean; dependencies?: string[] } = {}
): PluginResourceBundle {
  const bundleId = `$:/plugins/${id}`
  const ui = options.ui ? `${bundleId}/ui.js` : undefined
  return {
    id: bundleId,
    title: id,
    bundleType: 'plugin',
    readonly: true,
    enabled: options.enabled ?? true,
    manifest: { id, version: '1', pluginDependencies: options.dependencies ?? [], ...(ui ? { ui } : {}) },
    entries: ui
      ? [
          {
            id: ui,
            readonly: true,
            fields: {},
            content: { mimeType: 'application/javascript', data: 'export default { mount() {} }' }
          }
        ]
      : []
  }
}

test('禁用或卸载最后一个可选主界面会在提交前失败', () => {
  const store = new ResourceStore([
    pluginBundle('main-ui', { ui: true }),
    pluginBundle('disabled-ui', { ui: true, enabled: false })
  ])
  const packages = createPluginPackageManager(store)
  const before = store.exportItems()
  const changed = vi.fn()
  store.subscribe(changed)

  expect(() => packages.setEnabled(['main-ui'], false)).toThrow('Expected at least one enabled Application UI.')
  expect(() => packages.uninstall('main-ui')).toThrow('Expected at least one enabled Application UI.')
  expect(store.exportItems()).toEqual(before)
  expect(store.revision).toBe(0)
  expect(changed).not.toHaveBeenCalled()
})

test('安装、启用和批量修改均拒绝没有可选主界面的组合', () => {
  const main = pluginBundle('main-ui', { ui: true })
  const other = pluginBundle('other-ui', { ui: true, enabled: false })
  const mainAddon = pluginBundle('main-addon', { dependencies: ['main-ui'] })
  const otherAddon = pluginBundle('other-addon', { enabled: false, dependencies: ['other-ui'] })
  const store = new ResourceStore([main, other, mainAddon, otherAddon])
  const packages = createPluginPackageManager(store)
  const changed = vi.fn()
  store.subscribe(changed)

  packages.setEnabled(['other-ui'], true) // 可以有多个候选，但此时只有 main-ui 可选。
  const before = store.exportItems()
  expect(() => packages.install([pluginBundle('extension', { dependencies: ['other-ui'] })])).toThrow(
    /No Application UI can be enabled on its own/
  )
  expect(() => packages.setEnabled(['other-addon'], true)).toThrow(/No Application UI can be enabled on its own/)
  expect(() => packages.setEnabled(['main-ui', 'main-addon', 'other-ui'], false)).toThrow(
    /at least one enabled Application UI/
  )
  expect(store.exportItems()).toEqual(before)
  expect(store.revision).toBe(1)
  expect(changed).toHaveBeenCalledTimes(1)
  expect(store.getBundle('$:/plugins/extension')).toBeNull()

  packages.setEnabled(['other-ui'], false)
  expect(store.revision).toBe(2)
  expect(changed).toHaveBeenCalledTimes(2)
})
