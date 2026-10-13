import './preview-worker-dom-shim.ts'
import {compilePreviewRequest, createPreviewCompilerCache, serializePreviewDiagnostic} from './preview-compiler.ts'
import type {PreviewWorkerRequest, PreviewWorkerResponse} from './preview-types.ts'

const previewCompilerVendorUrl = '__LITE_WIKI_PREVIEW_COMPILER_VENDOR_URL__'
const workerScope = globalThis as unknown as {
  importScripts?: (url: string) => void
  onmessage: ((event: MessageEvent<PreviewWorkerRequest>) => void) | null
  postMessage(message: PreviewWorkerResponse): void
}

if (previewCompilerVendorUrl && previewCompilerVendorUrl !== '__LITE_WIKI_PREVIEW_COMPILER_VENDOR_URL__') {
  workerScope.importScripts?.(previewCompilerVendorUrl)
}

const cache = createPreviewCompilerCache()
const cancelledRequests = new Set<number>()

workerScope.onmessage = (event) => {
  const message = event.data

  if (message.type === 'invalidate') {
    for (const path of message.paths) {
      for (const [key, entry] of cache.modules) if (entry.path === path) cache.modules.delete(key)
      for (const [key, entry] of cache.resources) if (entry.path === path) cache.resources.delete(key)
    }
    return
  }

  if (message.type === 'cancel') {
    cancelledRequests.add(message.requestId)
    return
  }

  cancelledRequests.delete(message.requestId)
  void compilePreviewRequest(message.request, {
    cache,
    isCancelled: () => cancelledRequests.has(message.requestId),
  })
    .then((result) => {
      if (cancelledRequests.has(message.requestId)) {
        cancelledRequests.delete(message.requestId)
        return
      }
      workerScope.postMessage({
        requestId: message.requestId,
        result,
        type: 'compiled',
      })
    })
    .catch((error: unknown) => {
      if (cancelledRequests.has(message.requestId)) {
        cancelledRequests.delete(message.requestId)
        return
      }
      workerScope.postMessage({
        diagnostic: serializePreviewDiagnostic(error),
        requestId: message.requestId,
        type: 'failed',
      })
    })
}
