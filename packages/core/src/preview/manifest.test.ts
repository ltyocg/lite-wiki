import { type DependencyResourceBundle, type PluginResourceBundle, type Resource, ResourceStore } from '@lite-wiki/core'
import { expect, test } from 'vitest'
import { collectPreviewImportResolvers } from './manifest.ts'

test('resolver 名称只从插件 Bundle 的 manifest 收集', () => {
  const store = new ResourceStore([
    resolverPluginBundle('@scope/owner', ['documents']),
    resolverPluginBundle('silent-plugin'),
    resolverDependencyBundle(),
    resolverResource('loose-resource.js')
  ])
  expect(collectPreviewImportResolvers(store)).toStrictEqual(['documents'])
})

test('跨插件重名的 resolver 名称被拒绝', () => {
  const store = new ResourceStore([
    resolverPluginBundle('plugin-a', ['documents']),
    resolverPluginBundle('plugin-b', ['documents'])
  ])
  expect(() => collectPreviewImportResolvers(store)).toThrow(/Duplicate preview import resolver name/)
})

test('不符合命名 pattern 的 resolver 名称被拒绝', () => {
  // 'Documents' 通过 Core 的结构校验（非空字符串且不重复），由名称 pattern 校验拒绝。
  const store = new ResourceStore([resolverPluginBundle('plugin-a', ['Documents'])])
  expect(() => collectPreviewImportResolvers(store)).toThrow(/Invalid preview import resolver name/)
})

function resolverResource(id: string, data = 'export default {}') {
  return {
    id,
    content: { mimeType: 'application/javascript', data },
    fields: {}
  }
}

function resolverPluginBundle(id: string, importResolvers?: readonly string[]): PluginResourceBundle {
  return {
    bundleType: 'plugin',
    id: `$:/plugins/${id}`,
    manifest: {
      id,
      version: '1.0.0',
      entry: `$:/plugins/${id}/index.js`,
      ...(importResolvers ? { importResolvers } : {})
    },
    title: id,
    entries: [resolverResource(`$:/plugins/${id}/index.js`) as Resource]
  }
}

function resolverDependencyBundle(): DependencyResourceBundle {
  return {
    bundleType: 'dependency',
    id: '$:/dependencies/dep',
    title: 'dep',
    version: '1',
    moduleAliases: { dep: '$:/dependencies/dep.js' },
    entries: [resolverResource('$:/dependencies/dep.js') as Resource]
  }
}
