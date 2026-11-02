import { createRecordCatalog } from '@lite-wiki/runtime'
import { expect, test } from 'vitest'
import {
  parseRuntimeStoreItems,
  prepareRuntimeResources,
  type RuntimeResource,
  type RuntimeResourceBundle,
  selectEffectiveResources
} from './resources.ts'

test('Boot 快照校验、跨 Bundle 版本选择、别名收集和最小资源目录', () => {
  const original: RuntimeResource = {
    id: '$:/dependencies/dep.js',
    readonly: true,
    content: { mimeType: 'application/javascript', data: 'export default 1' },
    fields: { resourceType: 'module' },
    createdAt: '2026-10-30T00:00:00Z'
  }
  const shadow: RuntimeResource = {
    ...original,
    readonly: false,
    content: { mimeType: 'application/javascript', data: 'export default 2' },
    fields: { title: 'Edited' }
  }
  const dependency: RuntimeResourceBundle = {
    id: '$:/dependencies/dep',
    bundleType: 'dependency',
    moduleAliases: { dep: original.id, 'dep/index': original.id },
    entries: [original]
  }
  const loose = { id: 'loose.txt', content: { mimeType: 'text/plain', data: 'No metadata' } }
  const source = [dependency, shadow, loose]
  const sourceJson = JSON.stringify(source)
  const parsed = parseRuntimeStoreItems(source)
  const prepared = prepareRuntimeResources(parsed)
  expect(selectEffectiveResources(parsed).find((record) => record.id === original.id)?.content.data).toBe(
    shadow.content.data
  )
  expect(selectEffectiveResources(parseRuntimeStoreItems([shadow, dependency]))[0]?.content.data).toBe(
    shadow.content.data
  )
  expect(prepared.records).toStrictEqual([{ id: original.id, content: shadow.content }, loose])
  expect(JSON.stringify(source)).toBe(sourceJson)
  expect(prepared.moduleAliases).toStrictEqual(dependency.moduleAliases)
  const catalog = createRecordCatalog(prepared.records, { moduleAliases: prepared.moduleAliases })
  expect(catalog.resolve('dep')?.content.data).toBe(shadow.content.data)
  expect(catalog.resolve('dep/index')).toBe(catalog.resolve('dep'))
  shadow.content.data = 'changed after preparation'
  expect(catalog.resolve('dep')?.content.data).toBe('export default 2')

  const bundledShadow = { id: 'workspace', bundleType: 'generic', entries: [shadow] }
  expect(prepareRuntimeResources(parseRuntimeStoreItems([dependency, bundledShadow])).records[0]?.content.data).toBe(
    shadow.content.data
  )
  expect(() => parseRuntimeStoreItems({})).toThrow(/Invalid LiteWiki Store content/)
  expect(() => parseRuntimeStoreItems([null])).toThrow(/Invalid Store Resource/)
  for (const fields of [null, [], '', 1, false]) {
    expect(() => parseRuntimeStoreItems([{ ...loose, fields }])).toThrow(/Invalid Store Resource/)
  }
  expect(() => parseRuntimeStoreItems([{ ...dependency, entries: [dependency] }])).toThrow(
    /Nested ResourceBundle entry/
  )
  for (const moduleAliases of [{ dep: 'missing' }, { ' ': original.id }, { dep: 1 }]) {
    expect(() => parseRuntimeStoreItems([{ ...dependency, moduleAliases }])).toThrow(/moduleAliases is invalid/)
  }

  const conflictingDependency = {
    ...dependency,
    id: '$:/dependencies/other',
    moduleAliases: { dep: '$:/dependencies/other.js' },
    entries: [{ ...original, id: '$:/dependencies/other.js' }]
  }
  expect(() => prepareRuntimeResources(parseRuntimeStoreItems([dependency, conflictingDependency]))).toThrow(
    /Module alias conflict/
  )
  const sharedAliasShadow = { ...dependency, id: 'workspace-dep', entries: [shadow] }
  expect(prepareRuntimeResources(parseRuntimeStoreItems([dependency, sharedAliasShadow])).moduleAliases.dep).toBe(
    original.id
  )
})
