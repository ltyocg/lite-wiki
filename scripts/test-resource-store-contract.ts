import assert from 'node:assert/strict'
import {
  createResourceUri as createKernelResourceUri,
  parseResourceUri as parseKernelResourceUri,
} from '../src/kernel/resources/resource-address.ts'
import type { ResourceStore, ResourceStoreLayers } from '../src/kernel/resources/resource-types.ts'
import {
  CompositeResourceStore,
  createTextResourceRecord,
  DraftOverlayResourceStore,
  MemoryResourceStore,
} from '../src/platform/resources/resource-store.ts'

const layers: ResourceStoreLayers = {
  drafts: new DraftOverlayResourceStore(),
  runtime: new MemoryResourceStore('runtime'),
  system: new MemoryResourceStore('system', [], true),
  vendor: new MemoryResourceStore('vendor', [], true),
  workspace: new MemoryResourceStore('workspace', [
    createTextResourceRecord('lw://resource/Panel.tsx', 'export default function Panel() { return null }', 'text/tsx'),
  ]),
}
const implementation = new CompositeResourceStore(layers)
const contract = acceptResourceStore(implementation)

const canonicalUri = createKernelResourceUri('Panel.tsx')
assert.equal(canonicalUri, 'lw://resource/Panel.tsx')
assert.deepEqual(parseKernelResourceUri(canonicalUri), {
  canonicalUri,
  namespace: 'resource',
  path: 'Panel.tsx',
})
assert.equal(contract.resolve(canonicalUri)?.layer, 'workspace')
assert.equal(contract.read(canonicalUri)?.kind, 'text')

await contract.transaction((transaction) => {
  transaction.write('lw://resource/theme.json', { kind: 'text', mimeType: 'application/json', text: '{"mode":"dark"}' })
})
assert.equal(contract.read('lw://resource/theme.json')?.kind, 'text')

console.log('Resource Store 内核契约、地址实现和现有存储实现兼容性测试通过。')

function acceptResourceStore(store: ResourceStore): ResourceStore {
  return store
}
