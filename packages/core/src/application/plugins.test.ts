import { expect, test } from 'vitest'
import { createPluginManifest } from '../../../../scripts/lib/plugin-fixtures.ts'
import { planApplicationUIChoices } from './plugins.ts'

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
