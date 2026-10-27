import {
  createTextResourceRecord,
  isTextMimeType,
  MemoryResourceStore,
  type ResourceEvent,
  type ResourceStore,
} from '@lite-wiki/core'
import assert from 'node:assert/strict'

// 二进制资源以 base64 存储；用 Buffer 在测试里生成固定字节序列的编码。
const binaryFixture = Buffer.from([1, 2, 3]).toString('base64')

const store = new MemoryResourceStore([
  createTextResourceRecord('react', 'dependency', 'application/javascript', {
    fields: { resourceType: 'module', moduleAlias: 'react' },
    origin: { kind: 'dependency', specifier: 'react', version: '19.3.0' },
    layer: 'bundled',
  }),
  createTextResourceRecord('react', 'user override', 'text/tsx', {
    fields: { resourceType: 'component' },
    origin: { kind: 'user' },
    layer: 'document',
  }),
  createTextResourceRecord('$:/core/main.js', 'boot entry', 'application/javascript', {
    origin: { kind: 'core', id: '@lite-wiki/core' },
    layer: 'bundled',
  }),
])
const contract = acceptResourceStore(store)

assert.equal(contract.read('react')?.content.mimeType, 'text/tsx')
assert.equal(readText(contract, 'react'), 'user override')
assert.equal(contract.stat('react')?.overridden, true)
assert.deepEqual(
  contract.readSources('react').map(({ record, effective }) => ({ effective, layer: record.layer })),
  [
    { effective: true, layer: 'document' },
    { effective: false, layer: 'bundled' },
  ],
)

assert.throws(
  () => contract.write('$:/missing.js', { content: { mimeType: 'text/plain', data: 'nope' } }),
  /framework-reserved/,
)
contract.write('$:/core/main.js', {
  content: { mimeType: 'application/javascript', data: 'overridden entry' },
})
assert.equal(contract.read('$:/core/main.js')?.content.mimeType, 'application/javascript')
assert.equal(contract.stat('$:/core/main.js')?.overridden, true)
assert.equal(readText(contract, '$:/core/main.js'), 'overridden entry')

const overrideDeletion = contract.delete('$:/core/main.js')
assert.equal(overrideDeletion[0]?.type, 'reveal')
assert.equal(readText(contract, '$:/core/main.js'), 'boot entry')
assert.throws(() => contract.delete('$:/core/main.js'), /Bundled resources cannot be deleted directly/)

const documentSubscriptionEvents: ResourceEvent[] = []
const documentSubscriptionController = new AbortController()
contract.subscribe({ layer: 'document' }, (event) => documentSubscriptionEvents.push(event), {
  signal: documentSubscriptionController.signal,
})
const dependencyOverrideDeletion = contract.delete('react')
assert.equal(dependencyOverrideDeletion[0]?.type, 'reveal')
assert.equal(dependencyOverrideDeletion[0]?.next?.layer, 'bundled')
assert.equal(documentSubscriptionEvents.length, 1)
assert.equal(documentSubscriptionEvents[0]?.changes[0]?.type, 'reveal')
documentSubscriptionController.abort()

const reorderedFrameworkRecords = new MemoryResourceStore([
  createTextResourceRecord('$:/core/reordered.js', 'override', 'application/javascript', {
    origin: { kind: 'user' },
    layer: 'document',
  }),
  createTextResourceRecord('$:/core/reordered.js', 'bundled', 'application/javascript', {
    origin: { kind: 'core', id: '@lite-wiki/core' },
    layer: 'bundled',
  }),
])
assert.equal(readText(reorderedFrameworkRecords, '$:/core/reordered.js'), 'override')

contract.write('@/react', {
  content: { mimeType: 'text/tsx', data: 'export default 1' },
  fields: { resourceType: 'component' },
})
contract.write('生存/死亡是个问题', {
  content: { mimeType: 'text/markdown', data: '# 内容' },
  fields: { resourceType: 'document' },
})
assert.deepEqual(
  contract.list({ prefix: '@/' }).map((metadata) => metadata.id),
  ['@/react'],
)
assert.deepEqual(
  contract.list({ resourceType: 'document' }).map((metadata) => metadata.id),
  ['生存/死亡是个问题'],
)
assert.deepEqual(
  contract.readRecords({ resourceType: 'component' }).map((record) => record.id),
  ['@/react'],
)
const batchRecord = contract.readRecords({ ids: ['@/react'] })[0]
if (!batchRecord) throw new Error('未读取到批量资源记录。')
;(batchRecord.fields as { batchMutation?: boolean }).batchMutation = true
assert.equal(contract.readRecords({ ids: ['@/react'] })[0]?.fields.batchMutation, undefined)

const transactionEvents: ResourceEvent[] = []
const transactionController = new AbortController()
contract.subscribe({}, (event) => transactionEvents.push(event), { signal: transactionController.signal })
const transaction = contract.transaction((transactionStore) => {
  transactionStore.write('transaction/a', {
    content: { mimeType: 'text/plain', data: 'a' },
  })
  transactionStore.write('transaction/b', {
    content: { mimeType: 'text/plain', data: 'b' },
  })
  return 'committed'
})
assert.equal(transaction.value, 'committed')
assert.deepEqual(
  transaction.changes.map((change) => change.id),
  ['transaction/a', 'transaction/b'],
)
assert.equal(transactionEvents.length, 1)
assert.equal(transactionEvents[0]?.changes.length, 2)

const failedTransaction = () =>
  contract.transaction(() => {
    contract.write('transaction/rollback', {
      content: { mimeType: 'text/plain', data: 'temporary' },
    })
    throw new Error('abort')
  })
assert.throws(failedTransaction, /abort/)
assert.equal(contract.read('transaction/rollback'), null)

contract.write('binary', {
  content: { mimeType: 'application/octet-stream', data: binaryFixture },
  layer: 'ephemeral',
})
const binaryRecord = contract.read('binary')
if (!binaryRecord || binaryRecord.content.mimeType !== 'application/octet-stream')
  throw new Error('未读取到二进制资源。')
binaryRecord.content.data = 'tampered'
const isolatedBinary = contract.read('binary')
if (!isolatedBinary || isolatedBinary.content.mimeType !== 'application/octet-stream')
  throw new Error('未读取到二进制资源。')
assert.equal(isolatedBinary.content.data, binaryFixture)

const metadata = contract.stat('@/react')
if (!metadata) throw new Error('未读取到元数据。')
;(metadata.fields as { nested?: { value: number } }).nested = { value: 2 }
const isolatedMetadata = contract.stat('@/react')
assert.equal(isolatedMetadata?.fields.nested, undefined)

const transactionEventsBeforeAbort = transactionEvents.length
transactionController.abort()
contract.write('subscription/after-abort', {
  content: { mimeType: 'text/plain', data: 'after' },
})
assert.equal(transactionEvents.length, transactionEventsBeforeAbort)

console.log('Resource Store 新契约、bundled/document override、事务和资源身份测试通过。')

function acceptResourceStore(resourceStore: ResourceStore): ResourceStore {
  return resourceStore
}

function readText(resourceStore: ResourceStore, id: string): string | null {
  const record = resourceStore.read(id)
  return record && isTextMimeType(record.content.mimeType) ? record.content.data : null
}
