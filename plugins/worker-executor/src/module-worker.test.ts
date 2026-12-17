import { getRuntimeApi } from '@lite-wiki/runtime'
import vm from 'node:vm'
import { expect, test, vi } from 'vitest'
import { createRuntimeModuleWorker, ModuleReadiness, type RuntimeModuleWorkerInitialization } from './module-worker.ts'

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

test('Module Worker 按顺序加载启动脚本、兼容 file: 并在取消时清理资源', () => {
  const originalBlob = globalThis.Blob
  const originalWorker = globalThis.Worker
  const originalCreateObjectUrl = URL.createObjectURL
  const originalRevokeObjectUrl = URL.revokeObjectURL
  const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
  const createdBlobs: TestBlob[] = []
  const revokedUrls: string[] = []
  const initialization = { entry: 'task', records: [] }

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

    const runtimeController = new AbortController()
    const runtimeWorker = createRuntimeModuleWorker({
      initialization,
      signal: runtimeController.signal,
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
    runtimeController.abort()
    runtimeController.abort()
    expect(TestWorker.instances[0]?.terminated).toBe(true)
    expect(revokedUrls).toStrictEqual(['blob:test-0', 'blob:test-1', 'blob:test-2'])

    createdBlobs.length = 0
    revokedUrls.length = 0
    TestWorker.instances.length = 0
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: { protocol: 'file:' }
    })

    const fileController = new AbortController()
    const fileWorker = createRuntimeModuleWorker({
      initialization,
      signal: fileController.signal,
      bootstrapScripts: [{ source: 'self.steps = ["shim"]' }, { source: 'self.steps.push("compiler")' }],
      name: 'file-runtime-worker',
      workerSource: 'self.steps.push("worker")'
    })
    expect(fileWorker).toBeTruthy()
    expect(createdBlobs.length).toBe(1)
    const fileContext = vm.createContext({ self: {} })
    vm.runInContext(createdBlobs[0].source, fileContext)
    expect(Array.from(fileContext.self.steps)).toStrictEqual(['shim', 'compiler', 'worker'])
    fileController.abort()
    expect(() =>
      createRuntimeModuleWorker({
        initialization,
        name: 'aborted-worker',
        signal: fileController.signal,
        workerSource: ''
      })
    ).toThrow(fileController.signal.reason)
    expect(TestWorker.instances).toHaveLength(1)
  } finally {
    TestWorker.instances.length = 0
    Object.defineProperty(globalThis, 'Blob', { configurable: true, value: originalBlob })
    Object.defineProperty(globalThis, 'Worker', { configurable: true, value: originalWorker })
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreateObjectUrl })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevokeObjectUrl })
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation)
    else Reflect.deleteProperty(globalThis, 'location')
  }
})

test('Module Worker 协议与生命周期', async () => {
  const originalBlob = globalThis.Blob
  const originalWorker = globalThis.Worker
  const originalCreateObjectUrl = URL.createObjectURL
  const originalRevokeObjectUrl = URL.revokeObjectURL
  const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
  const createdBlobs: { source: string }[] = []
  const revokedUrls: string[] = []

  Object.defineProperty(globalThis, 'Blob', {
    configurable: true,
    value: class {
      constructor(parts: BlobPart[]) {
        this.source = parts.map(String).join('')
        createdBlobs.push(this)
      }

      source: string
    }
  })
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: TestWorker })
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value(blob: { source: string }) {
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
      value: { protocol: 'file:' }
    })

    const initialization: RuntimeModuleWorkerInitialization = {
      entry: 'task',
      moduleAliases: { dep: '$:/dep.js' },
      records: [
        {
          id: '$:/dep.js',
          content: { mimeType: 'application/javascript', data: 'exports.value = 41' }
        }
      ]
    }

    // 主线程：创建即下发初始化消息。
    const moduleController = new AbortController()
    const moduleWorker = createRuntimeModuleWorker({
      signal: moduleController.signal,
      bootstrapScripts: [{ source: '/* bootstrap */' }],
      initialization,
      name: 'test-module-worker',
      workerSource: '/* worker */'
    })
    const moduleWorkerInstance = TestWorker.instances[0]!
    expect(moduleWorker).toBe(moduleWorkerInstance)
    expect(moduleWorkerInstance.messages).toStrictEqual([{ ...initialization, type: 'initialize' }])
    moduleController.abort()
    expect(moduleWorkerInstance.terminated).toBe(true)

    // 主线程：初始化消息发送失败时终止 Worker 并回收 blob URL。
    createdBlobs.length = 0
    revokedUrls.length = 0
    TestWorker.instances.length = 0
    const originalPostMessage = TestWorker.prototype.postMessage
    TestWorker.prototype.postMessage = (): void => {
      throw new Error('postMessage 失败')
    }
    try {
      expect(() =>
        createRuntimeModuleWorker({
          initialization,
          name: 'unreachable',
          signal: new AbortController().signal,
          workerSource: '/* worker */'
        })
      ).toThrow(/postMessage 失败/)
      expect(TestWorker.instances[0]?.terminated).toBe(true)
      expect(revokedUrls.length).toBe(1)
    } finally {
      TestWorker.prototype.postMessage = originalPostMessage
    }

    // Worker 侧：未初始化抛错，初始化幂等且 setup 拿到可用的模块加载器。
    const readiness = new ModuleReadiness()
    await expect(() => readiness.requireInitialized()).rejects.toThrow(/not initialized/)
    using compiler = vi.spyOn(getRuntimeApi(), 'readRuntimeCompiler').mockReturnValue({ transform: (source) => source })
    let setups = 0
    readiness.startInitialization(initialization, async (loader) => {
      setups += 1
      const moduleExports = await loader.import('$:/dep.js')
      expect((moduleExports as { value?: number }).value).toBe(41)
    })
    readiness.startInitialization(initialization, () => {
      setups += 1
    })
    await readiness.requireInitialized()
    expect(setups).toBe(1)
    expect(compiler).toHaveBeenCalled()

    // Worker 侧：setup 失败记为初始化错误，requireInitialized 重复抛出同一错误。
    const failingReadiness = new ModuleReadiness()
    failingReadiness.startInitialization({ entry: 'task', records: [] }, () => {
      throw new Error('module worker setup failed')
    })
    await expect(() => failingReadiness.requireInitialized()).rejects.toThrow(/module worker setup failed/)
    await expect(() => failingReadiness.requireInitialized()).rejects.toThrow(/module worker setup failed/)
  } finally {
    Object.defineProperty(globalThis, 'Blob', { configurable: true, value: originalBlob })
    Object.defineProperty(globalThis, 'Worker', { configurable: true, value: originalWorker })
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreateObjectUrl })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevokeObjectUrl })
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation)
    else Reflect.deleteProperty(globalThis, 'location')
  }
})
