import type { ResourceEvent, ResourceStore } from '@lite-wiki/core'
import { createHostedResourceUri, parseResourceUri as parseKernelResourceUri } from '@lite-wiki/core'
import assert from 'node:assert/strict'
import {
  CompositeResourceStore,
  createTextResourceRecord,
  MemoryResourceStore,
} from '../packages/core/src/platform/resources/resource-store.ts'

const layers = {
  persistent: new MemoryResourceStore('persistent', [
    createTextResourceRecord('lw://home/Panel.tsx', 'export default function Panel() { return null }', 'text/tsx'),
  ]),
  temp: new MemoryResourceStore('temp'),
  readonly: new MemoryResourceStore('readonly', [], true),
}
const implementation = new CompositeResourceStore(layers)
const contract = acceptResourceStore(implementation)

const canonicalUri = createHostedResourceUri('home', 'Panel.tsx')
assert.equal(canonicalUri, 'lw://home/Panel.tsx')
assert.deepEqual(parseKernelResourceUri(canonicalUri), {
  canonicalUri,
  host: 'home',
  path: 'Panel.tsx',
})
assert.equal(contract.resolve(canonicalUri)?.layer, 'persistent')
assert.equal(contract.read(canonicalUri)?.kind, 'text')

const visiblePersistent = new MemoryResourceStore('persistent', [
  createTextResourceRecord('lw://home/overlay.txt', 'persistent', 'text/plain', {
    attributes: { source: 'persistent' },
  }),
])
const visibleTemp = new MemoryResourceStore('temp', [
  createTextResourceRecord('lw://home/overlay.txt', 'temp', 'text/plain', {
    attributes: { source: 'temp' },
  }),
])
const visibleComposite = new CompositeResourceStore({
  persistent: visiblePersistent,
  temp: visibleTemp,
  readonly: new MemoryResourceStore('readonly', [], true),
})
const compositeEvents: ResourceEvent[] = []
visibleComposite.subscribe({ prefix: 'lw://home/' }, (event) => compositeEvents.push(event))

visiblePersistent.write(
  'lw://home/overlay.txt',
  { kind: 'text', mimeType: 'text/plain', text: 'hidden update' },
  {
    attributes: { source: 'persistent-updated' },
  },
)
assert.equal(compositeEvents.length, 0)

visibleTemp.delete('lw://home/overlay.txt')
assert.equal(compositeEvents.length, 1)
assert.equal(compositeEvents[0].layer, 'composite')
assert.equal(compositeEvents[0].changes[0]?.type, 'update')
assert.equal(compositeEvents[0].changes[0]?.previous?.attributes.source, 'temp')
assert.equal(compositeEvents[0].changes[0]?.next?.attributes.source, 'persistent-updated')

visiblePersistent.delete('lw://home/overlay.txt')
assert.equal(compositeEvents.length, 2)
assert.equal(compositeEvents[1].changes[0]?.type, 'delete')

visibleTemp.write('lw://home/overlay.txt', { kind: 'text', mimeType: 'text/plain', text: 'created' })
assert.equal(compositeEvents.length, 3)
assert.equal(compositeEvents[2].changes[0]?.type, 'create')

visibleComposite.write('lw://state/query-filtered.json', {
  kind: 'text',
  mimeType: 'application/json',
  text: '{}',
})
assert.equal(compositeEvents.length, 3)

const directUri = createHostedResourceUri('home', 'direct-write.txt')
contract.write(directUri, { kind: 'text', mimeType: 'text/plain', text: 'written by store' })
assert.equal(contract.read(directUri)?.kind, 'text')
assert.deepEqual(
  contract.delete(directUri).map((change) => change.type),
  ['delete'],
)
assert.equal(contract.read(directUri), null)
assert.throws(
  () => contract.write('lw://system/readonly.js', { kind: 'text', mimeType: 'text/plain', text: 'nope' }),
  /只读资源不可写入/,
)

contract.write('lw://home/theme.json', {
  kind: 'text',
  mimeType: 'application/json',
  text: '{"mode":"dark"}',
})
assert.equal(contract.read('lw://home/theme.json')?.kind, 'text')

contract.write('lw://temp/binary.bin', {
  kind: 'binary',
  mimeType: 'application/octet-stream',
  bytes: new Uint8Array([1, 2, 3]),
})
const binaryContent = contract.read('lw://temp/binary.bin')
if (!binaryContent || binaryContent.kind !== 'binary') throw new Error('未读取到二进制资源。')
binaryContent.bytes[0] = 9
const storedBinaryContent = contract.read('lw://temp/binary.bin')
if (!storedBinaryContent || storedBinaryContent.kind !== 'binary') throw new Error('未读取到存储的二进制资源。')
assert.deepEqual([...storedBinaryContent.bytes], [1, 2, 3])

const stateUri = createHostedResourceUri('state', 'config/preferences.json')
assert.equal(stateUri, 'lw://state/config/preferences.json')
assert.deepEqual(parseKernelResourceUri(stateUri), {
  canonicalUri: stateUri,
  host: 'state',
  path: 'config/preferences.json',
})
contract.write(stateUri, { kind: 'text', mimeType: 'application/json', text: '{}' })
assert.equal(contract.resolve(stateUri)?.layer, 'persistent')

const metadataUri = parseKernelResourceUri('lw://home/metadata.json')
if (!metadataUri) throw new Error('未解析到元数据测试资源地址。')
const inputAttributes = { nested: { value: 1 } }
contract.write(metadataUri, { kind: 'text', mimeType: 'application/json', text: '{}' }, { attributes: inputAttributes })
Object.assign(metadataUri, { path: 'mutated-by-caller' })
inputAttributes.nested.value = 2

const metadata = contract.stat('lw://home/metadata.json')
if (!metadata) throw new Error('未读取到元数据测试资源。')
Object.assign(metadata.address, { path: 'mutated-by-reader' })
;(metadata.attributes.nested as { value: number }).value = 3

const isolatedMetadata = contract.stat('lw://home/metadata.json')
if (!isolatedMetadata) throw new Error('元数据测试资源被外部引用污染。')
assert.equal(isolatedMetadata.address.path, 'metadata.json')
assert.equal((isolatedMetadata.attributes.nested as { value: number }).value, 1)

const tempUri = createHostedResourceUri('temp', 'preview/cache.bin')
assert.equal(tempUri, 'lw://temp/preview/cache.bin')
contract.write(tempUri, { kind: 'text', mimeType: 'text/plain', text: 'temporary' })
assert.equal(contract.resolve(tempUri)?.layer, 'temp')

const controller = new AbortController()
let subscriptionEvents = 0
contract.subscribe({}, () => subscriptionEvents++, { signal: controller.signal })
contract.write('lw://home/subscription-before-abort.txt', {
  kind: 'text',
  mimeType: 'text/plain',
  text: 'before',
})
assert.equal(subscriptionEvents, 1)
controller.abort()
contract.write('lw://home/subscription-after-abort.txt', {
  kind: 'text',
  mimeType: 'text/plain',
  text: 'after',
})
assert.equal(subscriptionEvents, 1)

console.log('Resource Store 内核契约、地址实现和现有存储实现兼容性测试通过。')

function acceptResourceStore(store: ResourceStore): ResourceStore {
  return store
}
