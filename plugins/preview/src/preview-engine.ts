import { createPluginResourcePath, type ResourceStore } from '@lite-wiki/core'
import type { CssModuleServices } from '@lite-wiki/css-modules'
import previewPlugin from './index.ts'
import { compilePreviewRequest, createPreviewCompilerCache } from './preview-compiler.ts'
import type {
  PreviewCompileRequest,
  PreviewCompileResult,
  PreviewDiagnostic,
  PreviewWorkerRequest,
  PreviewWorkerResponse,
} from './preview-types.ts'

const previewWorkerPath = createPluginResourcePath(previewPlugin.id, 'preview-worker.js')
const previewCompilerVendorPath = createPluginResourcePath(previewPlugin.id, 'preview-compiler-vendor.js')

export class PreviewCompileCancelledError extends Error {
  constructor() {
    super('预览编译已取消。')
    this.name = 'PreviewCompileCancelledError'
  }
}

export type PreviewEngine = {
  compile(request: PreviewCompileRequest, options?: { signal?: AbortSignal }): Promise<PreviewCompileResult>
  dispose(): void
  invalidate(paths: readonly string[]): void
}

type PendingRequest = {
  reject: (error: unknown) => void
  resolve: (result: PreviewCompileResult) => void
}

export function createPreviewEngine(
  resourceStore: ResourceStore,
  cssModuleServices?: CssModuleServices,
): PreviewEngine {
  const fallbackCache = createPreviewCompilerCache()
  const workerState = createPreviewWorkerState(resourceStore)
  const pendingRequests = new Map<number, PendingRequest>()
  let nextRequestId = 1

  if (workerState) {
    workerState.worker.onmessage = (event: MessageEvent<PreviewWorkerResponse>) => {
      const message = event.data
      if (message.type === 'compiled') {
        pendingRequests.get(message.requestId)?.resolve(message.result)
      } else {
        pendingRequests.get(message.requestId)?.reject(createPreviewDiagnosticError(message.diagnostic))
      }
      pendingRequests.delete(message.requestId)
    }
    workerState.worker.onerror = (event) => {
      const error = event.error ?? new Error(event.message || '预览 Worker 发生未知错误。')
      for (const pending of pendingRequests.values()) pending.reject(error)
      pendingRequests.clear()
    }
  }

  return {
    compile(request, options) {
      const signal = options?.signal
      if (signal?.aborted) return Promise.reject(new PreviewCompileCancelledError())

      if (!workerState) return compileOnMainThread(request, signal)

      const requestId = nextRequestId
      nextRequestId += 1
      return new Promise<PreviewCompileResult>((resolve, reject) => {
        let removeAbortListener = () => {}
        const cleanup = () => {
          pendingRequests.delete(requestId)
          removeAbortListener()
        }
        const resolveResult = (result: PreviewCompileResult) => {
          cleanup()
          resolve(result)
        }
        const rejectResult = (error: unknown) => {
          cleanup()
          reject(error)
        }

        pendingRequests.set(requestId, {
          reject: rejectResult,
          resolve: resolveResult,
        })
        if (signal) {
          const handleAbort = () => {
            workerState.worker.postMessage({ requestId, type: 'cancel' } as PreviewWorkerRequest)
            rejectResult(new PreviewCompileCancelledError())
          }
          signal.addEventListener('abort', handleAbort, { once: true })
          removeAbortListener = () => signal.removeEventListener('abort', handleAbort)
        }
        workerState.worker.postMessage({ request, requestId, type: 'compile' })
      })
    },
    dispose() {
      for (const pending of pendingRequests.values()) pending.reject(new PreviewCompileCancelledError())
      pendingRequests.clear()
      if (workerState) {
        URL.revokeObjectURL(workerState.url)
        URL.revokeObjectURL(workerState.vendorUrl)
        workerState.worker.terminate()
      }
    },
    invalidate(paths) {
      for (const [key, entry] of fallbackCache.modules)
        if (paths.includes(entry.path)) fallbackCache.modules.delete(key)
      for (const [key, entry] of fallbackCache.resources)
        if (paths.includes(entry.path)) fallbackCache.resources.delete(key)
      workerState?.worker.postMessage({ paths: [...paths], type: 'invalidate' })
    },
  }

  function compileOnMainThread(request: PreviewCompileRequest, signal?: AbortSignal) {
    return compilePreviewRequest(request, {
      cache: fallbackCache,
      cssModuleServices,
      isCancelled: () => signal?.aborted === true,
    }).then((result) => {
      if (signal?.aborted) throw new PreviewCompileCancelledError()
      return result
    })
  }
}

function createPreviewWorkerState(
  resourceStore: ResourceStore,
): { url: string; vendorUrl: string; worker: Worker } | null {
  if (typeof Worker === 'undefined') return null
  const workerContent = resourceStore.read(previewWorkerPath)
  const vendorContent = resourceStore.read(previewCompilerVendorPath)
  if (
    !workerContent ||
    workerContent.content.kind !== 'text' ||
    !vendorContent ||
    vendorContent.content.kind !== 'text'
  )
    return null

  try {
    const isFileProtocol = typeof location !== 'undefined' && location.protocol === 'file:'
    const vendorUrl = URL.createObjectURL(new Blob([vendorContent.content.text], { type: 'application/javascript' }))
    const workerSource = isFileProtocol
      ? `${vendorContent.content.text}\n${workerContent.content.text.replace('__LITE_WIKI_PREVIEW_COMPILER_VENDOR_URL__', '')}`
      : workerContent.content.text.replace('__LITE_WIKI_PREVIEW_COMPILER_VENDOR_URL__', vendorUrl)
    const url = URL.createObjectURL(new Blob([workerSource], { type: 'application/javascript' }))
    return {
      url,
      vendorUrl,
      worker: new Worker(url, { name: 'lite-wiki-preview', type: 'classic' }),
    }
  } catch {
    return null
  }
}

function createPreviewDiagnosticError(diagnostic: PreviewDiagnostic): Error & PreviewDiagnostic {
  const error = new Error(diagnostic.message) as Error & PreviewDiagnostic
  Object.assign(error, diagnostic)
  return error
}
