import {
  type CoreResourceBundle,
  createResourceBundleSnapshot,
  type DependencyResourceBundle,
  isResourceBundle,
  type Resource,
  type ResourceBundle,
  ResourceStore,
} from '@lite-wiki/core'
import assert from 'node:assert/strict'
import { resolveFixtureResourceBundle } from './lib/resource-bundles.ts'

function resource(
  id: string,
  data: string,
  mimeType = 'text/plain',
  readonly = true,
  fields: Resource['fields'] = {}
): Resource {
  return {
    id,
    readonly,
    content: { mimeType, data },
    fields
  }
}

const originalBundle: CoreResourceBundle = {
  id: '$:/core',
  readonly: true,
  bundleType: 'core',
  entries: [resource('$:/core/main.ts', 'original', 'text/typescript', true)]
}

const store = new ResourceStore([originalBundle])
const dependencyBundle: DependencyResourceBundle = {
  id: '$:/dependencies/dep',
  readonly: true,
  bundleType: 'dependency',
  title: 'dep',
  version: 'test',
  moduleAliases: { dep: '$:/dependencies/dep.js', 'dep/index': '$:/dependencies/dep.js' },
  entries: [resource('$:/dependencies/dep.js', 'export default 1', 'application/javascript')],
}
const dependencyStore = new ResourceStore([dependencyBundle])
assert.equal(dependencyStore.getResource('$:/dependencies/dep.js')?.content.data, 'export default 1')
assert.deepEqual(dependencyStore.exportItems(), [dependencyBundle])

const snapshotModule = { id: '$:/core/main.ts', content: { mimeType: 'text/typescript', data: 'snapshot' } }
const rawSnapshot = [
  {
    ...originalBundle,
    entries: [snapshotModule],
  },
  dependencyBundle,
  { id: 'snapshot-text', content: { mimeType: 'text/plain', data: 'loose' } },
]
const rawSnapshotJson = JSON.stringify(rawSnapshot)
const snapshotStore = ResourceStore.fromSnapshot(rawSnapshot)
assert.deepEqual(snapshotStore.getResource('$:/core/main.ts')?.fields, {})
assert.deepEqual(snapshotStore.getResource('snapshot-text')?.fields, {})
assert.deepEqual(snapshotStore.getBundle(dependencyBundle.id), dependencyBundle)
assert.equal(JSON.stringify(rawSnapshot), rawSnapshotJson)
snapshotModule.content.data = 'mutated'
assert.equal(snapshotStore.getResource('$:/core/main.ts')?.content.data, 'snapshot')
assert.throws(() => ResourceStore.fromSnapshot({}), /Store items must be an array/)
assert.throws(() => ResourceStore.fromSnapshot([null]), /Invalid Store item/)
assert.throws(() => ResourceStore.fromSnapshot([{ id: 'invalid', content: {} }]), /Invalid Resource/)
for (const fields of [null, [], 'invalid', 1, false]) {
  assert.throws(
    () => ResourceStore.fromSnapshot([{ id: 'invalid', content: { mimeType: 'text/plain', data: '' }, fields }]),
    /Invalid Resource/,
  )
}
assert.throws(
  () => ResourceStore.fromSnapshot([{ ...originalBundle, entries: [originalBundle] }]),
  /ResourceBundle entries cannot be nested/,
)
assert.throws(
  () => ResourceStore.fromSnapshot([{ ...dependencyBundle, moduleAliases: { dep: '$:/dependencies/missing.js' } }]),
  /Dependency module alias points outside the Bundle/,
)
assert.throws(
  () =>
    createResourceBundleSnapshot(
      [
        resource('$:/dependencies/dep.js', 'export default 1', 'application/javascript'),
        resource('$:/dependencies/other.js', 'export default 2', 'application/javascript'),
      ],
      (entry) => ({ ...dependencyBundle, moduleAliases: { dep: entry.id }, entries: [] }),
    ),
  /Dependency module alias conflict/,
)
assert.throws(() => {
  const invalidBundle: DependencyResourceBundle = {
    ...dependencyBundle,
    moduleAliases: { dep: '$:/dependencies/missing.js' },
  }
  return new ResourceStore([invalidBundle])
}, /Dependency module alias points outside the Bundle/)
assert.throws(() => {
  const invalidBundle: DependencyResourceBundle = {
    ...dependencyBundle,
    moduleAliases: { ' ': '$:/dependencies/dep.js' },
  }
  return new ResourceStore([invalidBundle])
}, /Dependency module alias is invalid/)
assert.throws(() => {
  const invalidBundle: DependencyResourceBundle = {
    ...dependencyBundle,
    moduleAliases: { '$:/dependencies/dep.js': 'dep' },
  }
  return new ResourceStore([invalidBundle])
}, /Dependency module alias points outside the Bundle/)
assert.equal(store.get('$:/core')?.id, '$:/core')
assert.equal(store.getResource('$:/core/main.ts')?.content.data, 'original')
assert.equal(store.getBundle('$:/core')?.entries[0]?.id, '$:/core/main.ts')

store.writeResource('$:/core/main.ts', {
  content: { mimeType: 'text/typescript', data: 'shadow' },
  fields: { resourceType: 'module' }
})
assert.equal(store.getResource('$:/core/main.ts')?.content.data, 'shadow')
assert.deepEqual(
  store.getResourceVersions('$:/core/main.ts').map(({ readonly }) => readonly),
  [true, undefined]
)
assert.equal(store.getBundle('$:/core')?.entries[0]?.content.data, 'shadow')

const rawItems = store.exportItems()
const rawBundle = rawItems.find((item): item is ResourceBundle => isResourceBundle(item) && item.id === '$:/core')
assert.equal(rawBundle?.entries[0]?.content.data, 'original')
assert.equal(
  rawItems.some((item) => !isResourceBundle(item) && item.id === '$:/core/main.ts' && item.readonly !== true),
  true
)

store.deleteResource('$:/core/main.ts')
assert.equal(store.getResource('$:/core/main.ts')?.content.data, 'original')
assert.throws(() => store.deleteResource('$:/core/main.ts'), /Readonly Resource cannot be deleted/)
assert.throws(
  () =>
    store.writeBundle('$:/core', {
      bundleType: 'core',
      entries: []
    }),
  /Readonly ResourceBundle cannot be modified or shadowed/
)

const writableBundle = store.writeBundle('workspace', {
  bundleType: 'generic',
  title: 'Workspace',
  entries: []
})
assert.equal(writableBundle.readonly, undefined)
store.addResourceToBundle('workspace', {
  id: 'workspace/a.txt',
  content: { mimeType: 'text/plain', data: 'a' },
  fields: {}
})
assert.equal(store.getResource('workspace/a.txt')?.content.data, 'a')
store.writeResource('workspace/a.txt', {
  content: { mimeType: 'text/plain', data: 'updated' },
  fields: { resourceType: 'asset' }
})
assert.equal(store.getResource('workspace/a.txt')?.content.data, 'updated')
store.removeResourceFromBundle('workspace', 'workspace/a.txt')
assert.equal(store.getResource('workspace/a.txt'), null)
store.deleteBundle('workspace')
assert.equal(store.getBundle('workspace'), null)

const crossContainerStore = new ResourceStore([
  {
    id: 'base.txt',
    readonly: true,
    content: { mimeType: 'text/plain', data: 'base' },
    fields: {}
  },
  {
    id: 'other',
    readonly: false,
    bundleType: 'generic',
    entries: []
  }
])
crossContainerStore.addResourceToBundle('other', {
  id: 'base.txt',
  content: { mimeType: 'text/plain', data: 'cross-container shadow' },
  fields: {}
})
assert.equal(crossContainerStore.getResource('base.txt')?.content.data, 'cross-container shadow')
assert.equal(crossContainerStore.getBundle('other')?.entries[0]?.id, 'base.txt')

assert.throws(
  () =>
    new ResourceStore([
      resource('duplicate', 'one', 'text/plain', false),
      resource('duplicate', 'two', 'text/plain', false)
    ]),
  /Duplicate Resource version/
)
assert.throws(
  () =>
    new ResourceStore([
      { id: 'same', readonly: false, bundleType: 'generic', entries: [] },
      resource('same', 'resource')
    ]),
  /Resource id is occupied by a ResourceBundle/
)

const bundledItems = createResourceBundleSnapshot(
  [
    resource('$:/dependencies/react.js', 'react', 'application/javascript', true, {
      resourceType: 'module'
    }),
    resource('$:/core/main.ts', 'main', 'text/typescript', true)
  ],
  resolveFixtureResourceBundle
)
assert.equal(bundledItems.some(isResourceBundle), true)
const restoredStore = new ResourceStore(bundledItems)
assert.equal(restoredStore.getResource('$:/dependencies/react.js')?.content.data, 'react')
assert.equal(restoredStore.listResources().length, 2)
assert.equal(restoredStore.listBundles().length, 2)

const isolated = restoredStore.getResource('$:/core/main.ts')
if (!isolated) throw new Error('未读取到资源。')
isolated.content.data = 'mutated'
assert.equal(restoredStore.getResource('$:/core/main.ts')?.content.data, 'main')

console.log('Resource Store 的全局 ID 覆盖、Bundle 读取、Bundle 写入和直接 StoreItem[] 导出测试通过。')
