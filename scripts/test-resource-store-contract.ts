import type { ResourceEvent, ResourceStore } from '@lite-wiki/core'
import assert from 'node:assert/strict'
import {
  createTextResourceRecord,
  MemoryResourceStore,
} from '../packages/core/src/platform/resources/resource-store.ts'

const store = new MemoryResourceStore([
  createTextResourceRecord('react', 'dependency', 'application/javascript', {
    fields: { resourceType: 'module', moduleAlias: 'react' },
    origin: { kind: 'dependency', specifier: 'react', version: '19.3.0' },
    persistence: 'seed',
  }),
  createTextResourceRecord('react', 'user override', 'text/tsx', {
    fields: { resourceType: 'component' },
    origin: { kind: 'user' },
    persistence: 'document',
  }),
  createTextResourceRecord('$:/core/main.js', 'boot entry', 'application/javascript', {
    origin: { kind: 'core', id: '@lite-wiki/core' },
    persistence: 'seed',
  }),
])
const contract = acceptResourceStore(store)

assert.equal(contract.read('react')?.content.kind, 'text')
assert.equal(readText(contract, 'react'), 'user override')
assert.equal(contract.stat('react')?.overridden, true)
assert.deepEqual(
  contract.readSources('react').map(({ record, effective }) => ({ effective, persistence: record.persistence })),
  [
    { effective: true, persistence: 'document' },
    { effective: false, persistence: 'seed' },
  ],
)

assert.throws(
  () => contract.write('$:/missing.js', { content: { kind: 'text', mimeType: 'text/plain', text: 'nope' } }),
  /框架保留资源/,
)
contract.write('$:/core/main.js', {
  content: { kind: 'text', mimeType: 'application/javascript', text: 'overridden entry' },
})
assert.equal(contract.read('$:/core/main.js')?.content.kind, 'text')
assert.equal(contract.stat('$:/core/main.js')?.overridden, true)
assert.equal(readText(contract, '$:/core/main.js'), 'overridden entry')

const overrideDeletion = contract.delete('$:/core/main.js')
assert.equal(overrideDeletion[0]?.type, 'reveal')
assert.equal(readText(contract, '$:/core/main.js'), 'boot entry')
assert.throws(() => contract.delete('$:/core/main.js'), /基线资源不可直接删除/)

const documentSubscriptionEvents: ResourceEvent[] = []
const documentSubscriptionController = new AbortController()
contract.subscribe({ persistence: 'document' }, (event) => documentSubscriptionEvents.push(event), {
  signal: documentSubscriptionController.signal,
})
const dependencyOverrideDeletion = contract.delete('react')
assert.equal(dependencyOverrideDeletion[0]?.type, 'reveal')
assert.equal(dependencyOverrideDeletion[0]?.next?.persistence, 'seed')
assert.equal(documentSubscriptionEvents.length, 1)
assert.equal(documentSubscriptionEvents[0]?.changes[0]?.type, 'reveal')
documentSubscriptionController.abort()

const reorderedFrameworkRecords = new MemoryResourceStore([
  createTextResourceRecord('$:/core/reordered.js', 'override', 'application/javascript', {
    origin: { kind: 'user' },
    persistence: 'document',
  }),
  createTextResourceRecord('$:/core/reordered.js', 'seed', 'application/javascript', {
    origin: { kind: 'core', id: '@lite-wiki/core' },
    persistence: 'seed',
  }),
])
assert.equal(readText(reorderedFrameworkRecords, '$:/core/reordered.js'), 'override')

contract.write('@/react', {
  content: { kind: 'text', mimeType: 'text/tsx', text: 'export default 1' },
  fields: { resourceType: 'component' },
})
contract.write('生存/死亡是个问题', {
  content: { kind: 'text', mimeType: 'text/markdown', text: '# 内容' },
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
    content: { kind: 'text', mimeType: 'text/plain', text: 'a' },
  })
  transactionStore.write('transaction/b', {
    content: { kind: 'text', mimeType: 'text/plain', text: 'b' },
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
      content: { kind: 'text', mimeType: 'text/plain', text: 'temporary' },
    })
    throw new Error('abort')
  })
assert.throws(failedTransaction, /abort/)
assert.equal(contract.read('transaction/rollback'), null)

contract.write('binary', {
  content: { kind: 'binary', mimeType: 'application/octet-stream', bytes: new Uint8Array([1, 2, 3]) },
  persistence: 'ephemeral',
})
const binaryRecord = contract.read('binary')
if (!binaryRecord || binaryRecord.content.kind !== 'binary') throw new Error('未读取到二进制资源。')
binaryRecord.content.bytes[0] = 9
const isolatedBinary = contract.read('binary')
if (!isolatedBinary || isolatedBinary.content.kind !== 'binary') throw new Error('未读取到二进制资源。')
assert.deepEqual([...isolatedBinary.content.bytes], [1, 2, 3])

const metadata = contract.stat('@/react')
if (!metadata) throw new Error('未读取到元数据。')
;(metadata.fields as { nested?: { value: number } }).nested = { value: 2 }
const isolatedMetadata = contract.stat('@/react')
assert.equal(isolatedMetadata?.fields.nested, undefined)

const transactionEventsBeforeAbort = transactionEvents.length
transactionController.abort()
contract.write('subscription/after-abort', {
  content: { kind: 'text', mimeType: 'text/plain', text: 'after' },
})
assert.equal(transactionEvents.length, transactionEventsBeforeAbort)

console.log('Resource Store 新契约、seed/user override、事务和资源身份测试通过。')

function acceptResourceStore(resourceStore: ResourceStore): ResourceStore {
  return resourceStore
}

function readText(resourceStore: ResourceStore, id: string): string | null {
  const record = resourceStore.read(id)
  return record?.content.kind === 'text' ? record.content.text : null
}
