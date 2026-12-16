import vm from 'node:vm'
import type { PreviewWorkerRequest, PreviewWorkerResponse } from '../../plugins/preview/src/worker-protocol.ts'

/** 只模拟 Blob URL 和 Worker 传输，实际交付的脚本、模块编译器和 Loader 均在独立 realm 中执行。 */
export function createPreviewWorkerHarness(
  platform: Pick<typeof globalThis, 'EventTarget' | 'MessageEvent'>,
  onRequest?: (message: PreviewWorkerRequest) => void
) {
  const sources = new Map<string, string>()
  const importedScripts: string[] = []
  const contexts: vm.Context[] = []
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
    #onMessage?: (event: { data: PreviewWorkerRequest }) => void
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
        addEventListener: (type: string, listener: (event: { data: PreviewWorkerRequest }) => void) => {
          if (type === 'message') this.#onMessage = listener
        },
        postMessage: (data: PreviewWorkerResponse) => {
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
    }
    postMessage(message: PreviewWorkerRequest) {
      onRequest?.(message)
      this.#onMessage?.({ data: structuredClone(message) })
    }
    terminate() {
      this.#terminated = true
    }
  }
  const workerType: new (
    url: string
  ) => EventTarget & { postMessage(message: PreviewWorkerRequest): void; terminate(): void } = Worker
  return {
    Blob: SourceBlob,
    Worker: workerType,
    contexts,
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
