import assert from 'node:assert/strict'
import {
  createHomeResourceUri as createKernelHomeResourceUri,
  createStateResourceUri,
  createTempResourceUri,
  parseResourceUri as parseKernelResourceUri,
} from '../src/kernel/resources/resource-address.ts'
import type { ResourceStore } from '../src/kernel/resources/resource-types.ts'
import {
  CompositeResourceStore,
  createTextResourceRecord,
  DraftOverlayResourceStore,
  MemoryResourceStore,
} from '../src/platform/resources/resource-store.ts'

const layers = {
  drafts: new DraftOverlayResourceStore(),
  runtime: new MemoryResourceStore('runtime'),
  system: new MemoryResourceStore('system', [], true),
  vendor: new MemoryResourceStore('vendor', [], true),
  home: new MemoryResourceStore('home', [
    createTextResourceRecord('lw://home/Panel.tsx', 'export default function Panel() { return null }', 'text/tsx'),
  ]),
  state: new MemoryResourceStore('state'),
  temp: new MemoryResourceStore('temp'),
}
const implementation = new CompositeResourceStore(layers)
const contract = acceptResourceStore(implementation)

const canonicalUri = createKernelHomeResourceUri('Panel.tsx')
assert.equal(canonicalUri, 'lw://home/Panel.tsx')
assert.deepEqual(parseKernelResourceUri(canonicalUri), {
  canonicalUri,
  host: 'home',
  path: 'Panel.tsx',
})
assert.equal(contract.resolve(canonicalUri)?.layer, 'home')
assert.equal(contract.read(canonicalUri)?.kind, 'text')

await contract.transaction((transaction) => {
  transaction.write('lw://home/theme.json', { kind: 'text', mimeType: 'application/json', text: '{"mode":"dark"}' })
})
assert.equal(contract.read('lw://home/theme.json')?.kind, 'text')

const stateUri = createStateResourceUri('config/preferences.json')
assert.equal(stateUri, 'lw://state/config/preferences.json')
assert.deepEqual(parseKernelResourceUri(stateUri), {
  canonicalUri: stateUri,
  host: 'state',
  path: 'config/preferences.json',
})
await contract.transaction((transaction) => {
  transaction.write(stateUri, { kind: 'text', mimeType: 'application/json', text: '{}' })
})
await implementation.commitDrafts()
assert.equal(contract.resolve(stateUri)?.layer, 'state')

const tempUri = createTempResourceUri('preview/cache.bin')
assert.equal(tempUri, 'lw://temp/preview/cache.bin')
await contract.transaction((transaction) => {
  transaction.write(tempUri, { kind: 'text', mimeType: 'text/plain', text: 'temporary' })
})
await implementation.commitDrafts()
assert.equal(contract.resolve(tempUri)?.layer, 'temp')

console.log('Resource Store 内核契约、地址实现和现有存储实现兼容性测试通过。')

function acceptResourceStore(store: ResourceStore): ResourceStore {
  return store
}
