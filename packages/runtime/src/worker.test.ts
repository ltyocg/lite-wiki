import vm from 'node:vm'
import { expect, test } from 'vitest'
import { createRuntimeWorker } from './worker.ts'

type TestBlob = {
  mimeType: string
  source: string
}

class TestWorker {
  static instances: TestWorker[] = []
  messages: unknown[] = []
  terminated = false
  readonly url: string
  readonly options: WorkerOptions

  constructor(url: string, options: WorkerOptions) {
    this.url = url
    this.options = options
    TestWorker.instances.push(this)
  }

  postMessage(message: unknown): void {
    this.messages.push(message)
  }

  terminate(): void {
    this.terminated = true
  }
}

test('通用 Runtime Worker 创建、Bootstrap 注入和 file 协议', () => {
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
    }
  })
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: TestWorker })
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value(blob: TestBlob) {
      return 'blob:test-' + createdBlobs.indexOf(blob)
    }
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value(url: string) {
      revokedUrls.push(url)
    }
  })

  try {
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: { protocol: 'http:' }
    })

    const runtimeWorker = createRuntimeWorker({
      bootstrapScripts: [{ source: 'self.steps = ["shim"]' }, { source: 'self.steps.push("compiler")' }],
      name: 'test-runtime-worker',
      workerSource: 'self.steps.push("worker")'
    })
    expect(runtimeWorker).toBeTruthy()
    expect(TestWorker.instances[0]?.options.name).toBe('test-runtime-worker')
    expect(createdBlobs[0]?.source).toBe('self.steps = ["shim"]')
    expect(createdBlobs[1]?.source).toBe('self.steps.push("compiler")')
    const httpContext = vm.createContext({
      self: {},
      importScripts(...urls: string[]) {
        for (const url of urls)
          vm.runInContext(createdBlobs[Number(url.slice('blob:test-'.length))].source, httpContext)
      }
    })
    vm.runInContext(createdBlobs[2].source, httpContext)
    expect(Array.from(httpContext.self.steps)).toStrictEqual(['shim', 'compiler', 'worker'])
    runtimeWorker.dispose()
    expect(TestWorker.instances[0]?.terminated).toBe(true)
    expect(revokedUrls).toStrictEqual(['blob:test-0', 'blob:test-1', 'blob:test-2'])

    createdBlobs.length = 0
    revokedUrls.length = 0
    TestWorker.instances.length = 0
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: { protocol: 'file:' }
    })

    const fileWorker = createRuntimeWorker({
      bootstrapScripts: [{ source: 'self.steps = ["shim"]' }, { source: 'self.steps.push("compiler")' }],
      name: 'file-runtime-worker',
      workerSource: 'self.steps.push("worker")'
    })
    expect(fileWorker).toBeTruthy()
    expect(createdBlobs.length).toBe(1)
    const fileContext = vm.createContext({ self: {} })
    vm.runInContext(createdBlobs[0].source, fileContext)
    expect(Array.from(fileContext.self.steps)).toStrictEqual(['shim', 'compiler', 'worker'])
    fileWorker.dispose()
  } finally {
    Object.defineProperty(globalThis, 'Blob', { configurable: true, value: originalBlob })
    Object.defineProperty(globalThis, 'Worker', { configurable: true, value: originalWorker })
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreateObjectUrl })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevokeObjectUrl })
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation)
    else Reflect.deleteProperty(globalThis, 'location')
  }
})
