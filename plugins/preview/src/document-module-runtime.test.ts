import { type DependencyResourceBundle, type PluginResourceBundle, ResourceStore } from '@lite-wiki/core'
import { expect, test } from 'vitest'
import { createPluginManifest } from '../../../scripts/lib/plugin-fixtures.ts'
import { collectPreviewImportResolvers } from './document-module-runtime.ts'

const resource = (id: string, data = 'export default {}') => ({
  id,
  content: { mimeType: 'application/javascript', data },
  fields: {}
})

function pluginBundle(id: string, importResolvers?: readonly string[]): PluginResourceBundle {
  return {
    bundleType: 'plugin',
    id: `$:/plugins/${id}`,
    manifest: createPluginManifest(id, { importResolvers }),
    title: id,
    entries: [resource(`$:/plugins/${id}/index.js`)]
  }
}

const dependencyBundle: DependencyResourceBundle = {
  bundleType: 'dependency',
  id: '$:/dependencies/dep',
  title: 'dep',
  version: '1',
  moduleAliases: { dep: '$:/dependencies/dep.js' },
  entries: [resource('$:/dependencies/dep.js')]
}

test('resolver 名称只从插件 Bundle 的 manifest 收集', () => {
  const store = new ResourceStore([
    pluginBundle('@scope/owner', ['documents']),
    pluginBundle('silent-plugin'),
    dependencyBundle,
    resource('loose-resource.js')
  ])
  expect(collectPreviewImportResolvers(store)).toStrictEqual(['documents'])
})

test('跨插件重名的 resolver 名称被拒绝', () => {
  const store = new ResourceStore([pluginBundle('plugin-a', ['documents']), pluginBundle('plugin-b', ['documents'])])
  expect(() => collectPreviewImportResolvers(store)).toThrow(/Duplicate preview import resolver name/)
})

test('不符合命名 pattern 的 resolver 名称被拒绝', () => {
  // 'Documents' 通过 Core 的结构校验（非空字符串且不重复），由 Preview 拒绝。
  const store = new ResourceStore([pluginBundle('plugin-a', ['Documents'])])
  expect(() => collectPreviewImportResolvers(store)).toThrow(/Invalid preview import resolver name/)
})
