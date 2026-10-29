import {
  type CoreResourceBundle,
  createResourceBundleSnapshot,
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
const rawBundle = rawItems.find(
  (item): item is ResourceBundle => isResourceBundle(item) && item.id === '$:/core'
)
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
