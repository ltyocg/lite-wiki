import { createRecordCatalog } from '@lite-wiki/runtime'
import assert from 'node:assert/strict'
import {
  parseRuntimeStoreItems,
  prepareRuntimeResources,
  type RuntimeResource,
  type RuntimeResourceBundle,
  selectEffectiveResources,
} from '../packages/boot/src/resources.ts'

const original: RuntimeResource = {
  id: '$:/dependencies/dep.js',
  readonly: true,
  content: { mimeType: 'application/javascript', data: 'export default 1' },
  fields: { resourceType: 'module' },
  createdAt: '2026-10-30T00:00:00Z',
}
const shadow: RuntimeResource = {
  ...original,
  readonly: false,
  content: { mimeType: 'application/javascript', data: 'export default 2' },
  fields: { title: 'Edited' },
}
const dependency: RuntimeResourceBundle = {
  id: '$:/dependencies/dep',
  bundleType: 'dependency',
  title: 'dep',
  version: 'test',
  moduleAliases: { dep: original.id, 'dep/index': original.id },
  entries: [original],
}
const loose = { id: 'loose.txt', content: { mimeType: 'text/plain', data: 'No metadata' } }
const source = [dependency, shadow, loose]
const sourceJson = JSON.stringify(source)
const parsed = parseRuntimeStoreItems(source)
const prepared = prepareRuntimeResources(parsed)
assert.equal(
  selectEffectiveResources(parsed).find((record) => record.id === original.id)?.content.data,
  shadow.content.data,
)
assert.equal(
  selectEffectiveResources(parseRuntimeStoreItems([shadow, dependency]))[0]?.content.data,
  shadow.content.data,
)
assert.deepEqual(prepared.records, [{ id: original.id, content: shadow.content }, loose])
assert.equal(JSON.stringify(source), sourceJson)
assert.deepEqual(prepared.moduleAliases, dependency.moduleAliases)
const catalog = createRecordCatalog(prepared.records, { moduleAliases: prepared.moduleAliases })
assert.equal(catalog.resolve('dep')?.content.data, shadow.content.data)
assert.equal(catalog.resolve('dep/index'), catalog.resolve('dep'))
shadow.content.data = 'changed after preparation'
assert.equal(catalog.resolve('dep')?.content.data, 'export default 2')

const bundledShadow = { id: 'workspace', bundleType: 'generic', entries: [shadow] }
assert.equal(
  prepareRuntimeResources(parseRuntimeStoreItems([dependency, bundledShadow])).records[0]?.content.data,
  shadow.content.data,
)
assert.throws(() => parseRuntimeStoreItems({}), /Invalid LiteWiki Store content/)
assert.throws(() => parseRuntimeStoreItems([null]), /Invalid Store Resource/)
for (const fields of [null, [], '', 1, false]) {
  assert.throws(() => parseRuntimeStoreItems([{ ...loose, fields }]), /Invalid Store Resource/)
}
assert.throws(() => parseRuntimeStoreItems([{ ...dependency, entries: [dependency] }]), /Nested ResourceBundle entry/)
assert.throws(() => parseRuntimeStoreItems([dependency, dependency]), /Duplicate ResourceBundle id/)
assert.throws(() => parseRuntimeStoreItems([dependency, original]), /Duplicate Resource version/)
assert.throws(() => parseRuntimeStoreItems([shadow, { ...shadow, readonly: undefined }]), /Duplicate Resource version/)
assert.throws(
  () => parseRuntimeStoreItems([dependency, { ...loose, id: dependency.id }]),
  /Resource id is occupied by a ResourceBundle/,
)
for (const moduleAliases of [{ dep: 'missing' }, { ' ': original.id }, { dep: 1 }]) {
  assert.throws(() => parseRuntimeStoreItems([{ ...dependency, moduleAliases }]), /moduleAliases is invalid/)
}

const conflictingDependency = {
  ...dependency,
  id: '$:/dependencies/other',
  title: 'other',
  moduleAliases: { dep: '$:/dependencies/other.js' },
  entries: [{ ...original, id: '$:/dependencies/other.js' }],
}
assert.throws(
  () => prepareRuntimeResources(parseRuntimeStoreItems([dependency, conflictingDependency])),
  /Dependency module alias conflict/,
)
const sharedAliasShadow = { ...dependency, id: 'workspace-dep', entries: [shadow] }
assert.equal(
  prepareRuntimeResources(parseRuntimeStoreItems([dependency, sharedAliasShadow])).moduleAliases.dep,
  original.id,
)

console.log('Boot 快照校验、跨 Bundle 版本选择、别名收集和最小资源目录测试通过。')
