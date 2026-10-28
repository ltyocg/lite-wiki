import {
  createResourcePackageSnapshot,
  createTextResourceRecord,
  isTextMimeType,
  type ResourceEvent,
  ResourceStore,
} from '@lite-wiki/core'
import assert from 'node:assert/strict'
import { resolveFixtureResourcePackage } from './lib/resource-packages.ts'

// 二进制资源以 base64 存储；用 Buffer 在测试里生成固定字节序列的编码。
const binaryFixture = Buffer.from([1, 2, 3]).toString('base64')

const store = new ResourceStore(
  createResourcePackageSnapshot(
    [
      createTextResourceRecord('$:/dependencies/react.js', 'original dependency', 'application/javascript', {
        fields: { resourceType: 'module', moduleAlias: 'react' },
        variant: 'original',
        editable: false,
      }),
      createTextResourceRecord('$:/core/main.js', 'boot entry', 'application/javascript', {
        variant: 'original',
        editable: false,
      }),
    ],
    resolveFixtureResourcePackage,
  ),
)
const contract = acceptResourceStore(store)

contract.write('$:/dependencies/react.js', {
  content: { mimeType: 'text/tsx', data: 'user shadow' },
  fields: { resourceType: 'module', moduleAlias: 'react' },
})
assert.equal(contract.getRecord('$:/dependencies/react.js')?.content.mimeType, 'text/tsx')
assert.equal(readText(contract, '$:/dependencies/react.js'), 'user shadow')
assert.equal(contract.getMetadata('$:/dependencies/react.js')?.hasShadow, true)
assert.equal(contract.getMetadata('$:/dependencies/react.js')?.variant, 'shadow')
assert.deepEqual(
  contract.listPackageSummaries().map((pkg) => pkg.id),
  ['$:/core', '$:/dependencies/react'],
)
assert.deepEqual(
  contract.getSources('$:/dependencies/react.js').map(({ package: pkg, record, effective }) => ({
    packageId: pkg?.id,
    effective,
    variant: record.variant,
  })),
  [
    { packageId: '$:/dependencies/react', effective: false, variant: 'original' },
    { packageId: undefined, effective: true, variant: 'shadow' },
  ],
)

assert.throws(
  () => contract.write('$:/missing.js', { content: { mimeType: 'text/plain', data: 'nope' } }),
  /framework-reserved/,
)
contract.write('$:/core/main.js', {
  content: { mimeType: 'application/javascript', data: 'overridden entry' },
})
assert.equal(contract.getRecord('$:/core/main.js')?.content.mimeType, 'application/javascript')
assert.equal(contract.getMetadata('$:/core/main.js')?.hasShadow, true)
assert.equal(contract.getMetadata('$:/core/main.js')?.variant, 'shadow')
assert.equal(readText(contract, '$:/core/main.js'), 'overridden entry')
assert.equal(contract.getMetadata('$:/core/main.js')?.packageId, undefined)
assert.equal(
  contract
    .listPackageRecords('$:/core')
    .some((pkg) => pkg.entries.some((entry) => entry.id === '$:/core/main.js') && pkg.variant === 'original'),
  true,
)
assert.equal(
  contract
    .exportPersistentSnapshot()
    .some((root) => 'id' in root && root.id === '$:/core/main.js' && root.variant === 'shadow'),
  true,
)

const shadowDeletion = contract.delete('$:/core/main.js')
assert.equal(shadowDeletion[0]?.type, 'reveal')
assert.equal(readText(contract, '$:/core/main.js'), 'boot entry')
assert.throws(() => contract.delete('$:/core/main.js'), /Original resource cannot be deleted directly/)

const packageShadowStore = new ResourceStore(
  createResourcePackageSnapshot(
    [
      createTextResourceRecord('$:/core/package-shadow.js', 'original', 'application/javascript', {
        variant: 'original',
        editable: false,
      }),
    ],
    resolveFixtureResourcePackage,
  ),
)
const packageChanges = packageShadowStore.setPackageEntries('$:/core', [
  {
    id: '$:/core/package-shadow.js',
    content: { mimeType: 'application/javascript', data: 'shadow package' },
    fields: {},
  },
])
assert.equal(packageChanges[0]?.type, 'update')
assert.equal(readText(packageShadowStore, '$:/core/package-shadow.js'), 'shadow package')
assert.equal(packageShadowStore.getSources('$:/core/package-shadow.js').length, 2)
packageShadowStore.write('$:/core/package-shadow.js', {
  content: { mimeType: 'application/javascript', data: 'shadow package updated' },
})
assert.equal(readText(packageShadowStore, '$:/core/package-shadow.js'), 'shadow package updated')

const packageConflictStore = new ResourceStore(
  createResourcePackageSnapshot(
    [
      createTextResourceRecord('$:/core/package-conflict.js', 'original', 'application/javascript', {
        variant: 'original',
        editable: false,
      }),
    ],
    resolveFixtureResourcePackage,
  ),
)
packageConflictStore.write('$:/core/package-conflict.js', {
  content: { mimeType: 'application/javascript', data: 'loose shadow' },
})
assert.throws(
  () =>
    packageConflictStore.setPackageEntries('$:/core', [
      {
        id: '$:/core/package-conflict.js',
        content: { mimeType: 'application/javascript', data: 'package shadow' },
        fields: {},
      },
    ]),
  /Duplicate resource record/,
)
assert.equal(readText(packageConflictStore, '$:/core/package-conflict.js'), 'loose shadow')

const reservedShadowOnly = createTextResourceRecord('$:/core/shadow-only.js', 'shadow', 'text/plain', {
  variant: 'shadow',
  editable: true,
})
assert.throws(() => new ResourceStore([reservedShadowOnly]), /missing its original record/)

const packageIdSnapshot = createResourcePackageSnapshot(
  [
    createTextResourceRecord('$:/core/main.js', 'boot entry', 'application/javascript', {
      variant: 'original',
      editable: false,
    }),
  ],
  resolveFixtureResourcePackage,
)
const packageIdResource = createTextResourceRecord('$:/core', '资源占用包地址', 'text/plain', {
  variant: 'original',
  editable: true,
})
assert.throws(() => new ResourceStore([packageIdResource, ...packageIdSnapshot]), /occupied by a package/)
const packageIdStore = new ResourceStore(packageIdSnapshot)
assert.throws(
  () => packageIdStore.write('$:/core', { content: { mimeType: 'text/plain', data: 'nope' } }),
  /occupied by a package/,
)
assert.throws(
  () =>
    packageIdStore.setLooseEntries([{ id: '$:/core', content: { mimeType: 'text/plain', data: 'nope' }, fields: {} }]),
  /occupied by a package/,
)
assert.throws(
  () =>
    packageIdStore.setPackageEntries('$:/core', [
      { id: '$:/core', content: { mimeType: 'text/plain', data: 'nope' }, fields: {} },
    ]),
  /occupied by a package/,
)

const workspaceSubscriptionEvents: ResourceEvent[] = []
const workspaceSubscriptionController = new AbortController()
const subscriptionStore = new ResourceStore(
  createResourcePackageSnapshot(
    [
      createTextResourceRecord('$:/dependencies/react.js', 'original', 'application/javascript', {
        fields: { moduleAlias: 'react' },
        variant: 'original',
        editable: false,
      }),
    ],
    resolveFixtureResourcePackage,
  ),
)
subscriptionStore.subscribe({ variant: 'shadow' }, (event) => workspaceSubscriptionEvents.push(event), {
  signal: workspaceSubscriptionController.signal,
})
subscriptionStore.write('$:/dependencies/react.js', {
  content: { mimeType: 'application/javascript', data: 'shadow' },
})
assert.equal(workspaceSubscriptionEvents.length, 1)
assert.equal(workspaceSubscriptionEvents[0]?.changes[0]?.type, 'update')
const revealed = subscriptionStore.delete('$:/dependencies/react.js')
assert.equal(revealed[0]?.type, 'reveal')
workspaceSubscriptionController.abort()

const reorderedFrameworkRecords = new ResourceStore(
  createResourcePackageSnapshot(
    [
      createTextResourceRecord('$:/core/reordered.js', 'shadow', 'application/javascript', {
        variant: 'shadow',
        editable: true,
      }),
      createTextResourceRecord('$:/core/reordered.js', 'original', 'application/javascript', {
        variant: 'original',
        editable: false,
      }),
    ],
    resolveFixtureResourcePackage,
  ),
)
assert.equal(readText(reorderedFrameworkRecords, '$:/core/reordered.js'), 'shadow')

contract.write('@/react', {
  content: { mimeType: 'text/tsx', data: 'export default 1' },
  fields: { resourceType: 'component' },
})
contract.write('生存/死亡是个问题', {
  content: { mimeType: 'text/markdown', data: '# 内容' },
  fields: { resourceType: 'document' },
})
const exportedSnapshot = contract.exportPersistentSnapshot()
assert.equal(
  exportedSnapshot.some((root) => 'id' in root && root.id === '@/react' && root.variant === 'original'),
  true,
)
const restoredStore = new ResourceStore(exportedSnapshot)
assert.equal(readText(restoredStore, '$:/core/main.js'), 'boot entry')
assert.equal(readText(restoredStore, '@/react'), 'export default 1')
assert.equal(readText(restoredStore, '生存/死亡是个问题'), '# 内容')
assert.deepEqual(
  contract.listMetadata({ prefix: '@/' }).map((metadata) => metadata.id),
  ['@/react'],
)
assert.deepEqual(
  contract.listMetadata({ resourceType: 'document' }).map((metadata) => metadata.id),
  ['生存/死亡是个问题'],
)
assert.deepEqual(
  contract.listRecords({ resourceType: 'component' }).map((record) => record.id),
  ['@/react'],
)
const batchRecord = contract.listRecords({ ids: ['@/react'] })[0]
if (!batchRecord) throw new Error('未读取到批量资源记录。')
;(batchRecord.fields as { batchMutation?: boolean }).batchMutation = true
assert.equal(contract.listRecords({ ids: ['@/react'] })[0]?.fields.batchMutation, undefined)

contract.write('binary', {
  content: { mimeType: 'application/octet-stream', data: binaryFixture },
})
const binaryRecord = contract.getRecord('binary')
if (!binaryRecord || binaryRecord.content.mimeType !== 'application/octet-stream')
  throw new Error('未读取到二进制资源。')
binaryRecord.content.data = 'tampered'
const isolatedBinary = contract.getRecord('binary')
if (!isolatedBinary || isolatedBinary.content.mimeType !== 'application/octet-stream')
  throw new Error('未读取到二进制资源。')
assert.equal(isolatedBinary.content.data, binaryFixture)

const metadata = contract.getMetadata('@/react')
if (!metadata) throw new Error('未读取到元数据。')
;(metadata.fields as { nested?: { value: number } }).nested = { value: 2 }
const isolatedMetadata = contract.getMetadata('@/react')
assert.equal(isolatedMetadata?.fields.nested, undefined)

const looseEvents: ResourceEvent[] = []
const looseController = new AbortController()
contract.subscribe({}, (event) => looseEvents.push(event), { signal: looseController.signal })
const looseChanges = contract.setLooseEntries([
  {
    id: 'package/a',
    content: { mimeType: 'text/plain', data: 'a' },
    fields: {},
  },
  {
    id: 'package/b',
    content: { mimeType: 'text/plain', data: 'b' },
    fields: {},
  },
])
assert.deepEqual(
  looseChanges.map((change) => change.id),
  ['@/react', '生存/死亡是个问题', 'binary', 'package/a', 'package/b'],
)
assert.equal(looseEvents.length, 1)
assert.equal(looseEvents[0]?.changes.length, 5)
assert.equal(readText(contract, 'package/a'), 'a')
assert.equal(contract.getRecord('@/react'), null)
assert.throws(
  () =>
    contract.setLooseEntries([
      { id: 'duplicate', content: { mimeType: 'text/plain', data: 'a' }, fields: {} },
      { id: 'duplicate', content: { mimeType: 'text/plain', data: 'b' }, fields: {} },
    ]),
  /Duplicate loose resource entry/,
)
looseController.abort()
const looseEventsBeforeAbort = looseEvents.length
contract.write('subscription/after-abort', {
  content: { mimeType: 'text/plain', data: 'after' },
})
assert.equal(looseEvents.length, looseEventsBeforeAbort)

console.log('Resource Store original/shadow 契约、资源包覆盖、批量资源替换和资源身份测试通过。')

function acceptResourceStore(resourceStore: ResourceStore): ResourceStore {
  return resourceStore
}

function readText(resourceStore: ResourceStore, id: string): string | null {
  const record = resourceStore.getRecord(id)
  return record && isTextMimeType(record.content.mimeType) ? record.content.data : null
}
