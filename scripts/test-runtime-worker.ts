import { createRuntimeWorker } from '@lite-wiki/runtime'
import assert from 'node:assert/strict'

type TestBlob = {
  mimeType: string
  source: string
}

class TestWorker {
  static instances: TestWorker[] = []
  terminated = false
  readonly url: string
  readonly options: WorkerOptions

  constructor(url: string, options: WorkerOptions) {
    this.url = url
    this.options = options
    TestWorker.instances.push(this)
  }

  terminate(): void {
    this.terminated = true
  }
}

const originalBlob = globalThis.Blob
const originalWorker = globalThis.Worker
const originalCreateObjectUrl = URL.createObjectURL
const originalRevokeObjectUrl = URL.revokeObjectURL
const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
const createdBlobs: TestBlob[] = []
const revokedUrls: string[] = []

Object.defineProperty(globalThis, 'Blob', {
  configurable: true,
  value: class {
    constructor(parts: BlobPart[], options?: BlobPropertyBag) {
      this.source = parts.map(String).join('')
      this.mimeType = options?.type ?? ''
      createdBlobs.push(this)
    }

    mimeType: string
    source: string
  },
})
Object.defineProperty(globalThis, 'Worker', { configurable: true, value: TestWorker })
Object.defineProperty(URL, 'createObjectURL', {
  configurable: true,
  value(blob: TestBlob) {
    return 'blob:test-' + createdBlobs.indexOf(blob)
  },
})
Object.defineProperty(URL, 'revokeObjectURL', {
  configurable: true,
  value(url: string) {
    revokedUrls.push(url)
  },
})

try {
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: { protocol: 'http:' },
  })

  const runtimeWorker = createRuntimeWorker({
    bootstrapScripts: [{ placeholder: '__BOOTSTRAP__', source: 'self.bootstrapReady = true' }],
    name: 'test-runtime-worker',
    workerSource: 'importScripts("__BOOTSTRAP__")',
  })
  assert.ok(runtimeWorker)
  assert.equal(TestWorker.instances[0]?.options.name, 'test-runtime-worker')
  assert.equal(createdBlobs[0]?.source, 'self.bootstrapReady = true')
  assert.match(createdBlobs[1]?.source ?? '', /blob:test-0/)
  runtimeWorker.dispose()
  assert.equal(TestWorker.instances[0]?.terminated, true)
  assert.deepEqual(revokedUrls, ['blob:test-0', 'blob:test-1'])

  createdBlobs.length = 0
  revokedUrls.length = 0
  TestWorker.instances.length = 0
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: { protocol: 'file:' },
  })

  const fileWorker = createRuntimeWorker({
    bootstrapScripts: [{ placeholder: '__BOOTSTRAP__', source: 'self.bootstrapReady = true' }],
    name: 'file-runtime-worker',
    workerSource: 'importScripts("__BOOTSTRAP__")',
  })
  assert.ok(fileWorker)
  assert.equal(createdBlobs.length, 1)
  assert.equal(createdBlobs[0]?.source, 'self.bootstrapReady = true\nimportScripts("")')
  fileWorker.dispose()
} finally {
  Object.defineProperty(globalThis, 'Blob', { configurable: true, value: originalBlob })
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: originalWorker })
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreateObjectUrl })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevokeObjectUrl })
  if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation)
  else Reflect.deleteProperty(globalThis, 'location')
}

console.log('通用 Runtime Worker 创建、Bootstrap 注入、file 协议和生命周期测试通过。')
