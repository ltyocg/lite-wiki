import type { ResourceStore } from '@lite-wiki/core'
import { createHostedResourceUri, parseResourceUri as parseKernelResourceUri } from '@lite-wiki/core'
import assert from 'node:assert/strict'
import {
  CompositeResourceStore,
  createTextResourceRecord,
  DraftOverlayResourceStore,
  MemoryResourceStore,
} from '../packages/core/src/platform/resources/resource-store.ts'

const layers = {
  drafts: new DraftOverlayResourceStore(),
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

layers.drafts.write('lw://home/theme.json', {
  kind: 'text',
  mimeType: 'application/json',
  text: '{"mode":"dark"}',
})
assert.equal(contract.read('lw://home/theme.json')?.kind, 'text')

layers.drafts.write('lw://temp/binary.bin', {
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
layers.drafts.write(stateUri, { kind: 'text', mimeType: 'application/json', text: '{}' })
await implementation.commitDrafts()
assert.equal(contract.resolve(stateUri)?.layer, 'persistent')

const tempUri = createHostedResourceUri('temp', 'preview/cache.bin')
assert.equal(tempUri, 'lw://temp/preview/cache.bin')
layers.drafts.write(tempUri, { kind: 'text', mimeType: 'text/plain', text: 'temporary' })
await implementation.commitDrafts()
assert.equal(contract.resolve(tempUri)?.layer, 'temp')

const controller = new AbortController()
let subscriptionEvents = 0
contract.subscribe({}, () => subscriptionEvents++, { signal: controller.signal })
layers.drafts.write('lw://home/subscription-before-abort.txt', {
  kind: 'text',
  mimeType: 'text/plain',
  text: 'before',
})
assert.equal(subscriptionEvents, 1)
controller.abort()
layers.drafts.write('lw://home/subscription-after-abort.txt', {
  kind: 'text',
  mimeType: 'text/plain',
  text: 'after',
})
assert.equal(subscriptionEvents, 1)

console.log('Resource Store 内核契约、地址实现和现有存储实现兼容性测试通过。')

function acceptResourceStore(store: ResourceStore): ResourceStore {
  return store
}
