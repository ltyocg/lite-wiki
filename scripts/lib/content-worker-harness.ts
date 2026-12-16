import vm from 'node:vm'
import type { TaskRequest, TaskResponse } from '../../plugins/worker-executor/src/protocol.ts'

/** 只模拟 Blob URL 和 Worker 传输，实际交付的脚本、模块编译器和 Loader 均在独立 realm 中执行。 */
export function createContentWorkerHarness(
  platform: Pick<typeof globalThis, 'EventTarget' | 'MessageEvent'>,
  onRequest?: (message: TaskRequest) => void
) {
  const sources = new Map<string, string>()
  const importedScripts: string[] = []
  const contexts: vm.Context[] = []
  let activeWorkers = 0
  let taskCount = 0
  let nextUrl = 0
  class SourceBlob extends Blob {
    readonly source: string
    constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
      super(parts, options)
      this.source = parts.join('')
    }
  }
  const readSource = (url: string) => {
    const source = sources.get(url)
    if (source === undefined) throw new Error(`Unknown or revoked Blob URL: ${url}`)
    return source
  }
  class Worker extends platform.EventTarget {
    #onMessage?: (event: { data: TaskRequest }) => void
    #terminated = false

    constructor(url: string) {
      super()
      const context = vm.createContext({
        console,
        setTimeout,
        clearTimeout,
        TextEncoder,
        TextDecoder,
        AbortController,
        AbortSignal,
        Event,
        EventTarget,
        MessageEvent,
        queueMicrotask,
        structuredClone,
        URL,
        addEventListener: (type: string, listener: (event: { data: TaskRequest }) => void) => {
          if (type === 'message') this.#onMessage = listener
        },
        postMessage: (data: TaskResponse) => {
          if (!this.#terminated)
            this.dispatchEvent(new platform.MessageEvent('message', { data: structuredClone(data) }))
        },
        importScripts: (...urls: string[]) => {
          for (const url of urls) {
            importedScripts.push(url)
            vm.runInContext(readSource(url), context, { filename: url })
          }
        }
      })
      contexts.push(context)
      vm.runInContext(readSource(url), context, { filename: url })
      activeWorkers++
    }
    postMessage(message: TaskRequest) {
      if (message.type === 'run') taskCount++
      onRequest?.(message)
      this.#onMessage?.({ data: structuredClone(message) })
    }
    terminate() {
      if (!this.#terminated) activeWorkers--
      this.#terminated = true
    }
  }
  const workerType: new (url: string) => EventTarget & { postMessage(message: TaskRequest): void; terminate(): void } =
    Worker
  return {
    Blob: SourceBlob,
    Worker: workerType,
    contexts,
    get taskCount() {
      return taskCount
    },
    get activeWorkers() {
      return activeWorkers
    },
    importedScripts,
    readSource,
    createObjectURL(blob: Blob) {
      if (!(blob instanceof SourceBlob)) throw new Error('Expected a local test Blob')
      const url = `blob:built-artifact-${nextUrl++}`
      sources.set(url, blob.source)
      return url
    },
    revokeObjectURL(url: string) {
      sources.delete(url)
    }
  }
}
