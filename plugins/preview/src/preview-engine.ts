import { createPluginResourcePath, type ResourceStore } from '@lite-wiki/core'
import type { RuntimeResourceRecord } from '@lite-wiki/core/runtime'
import type { CssModuleServices } from '@lite-wiki/css-modules'
import { readRuntimeCompiler } from '@lite-wiki/runtime-bridge'
import { getPreviewCompilerDependencies } from './preview-compiler-dependencies.ts'
import { compilePreviewRequest, createPreviewCompilerCache } from './preview-compiler.ts'
import type {
  PreviewCompileRequest,
  PreviewCompileResult,
  PreviewDiagnostic,
  PreviewWorkerRequest,
  PreviewWorkerResponse,
} from './preview-types.ts'

const previewPluginId = '@lite-wiki/preview'
const previewWorkerPath = createPluginResourcePath(previewPluginId, 'preview-worker.js')
const previewWorkerShimPath = createPluginResourcePath(previewPluginId, 'preview-worker-dom-shim.js')
const previewCompilerVendorPath = createPluginResourcePath(previewPluginId, 'preview-compiler-vendor.js')
const runtimeCompilerPath = '$:/core/runtime-compiler.js'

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
  let mainThreadCompilerPromise: Promise<void> | undefined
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
        if (workerState.shimUrl) URL.revokeObjectURL(workerState.shimUrl)
        if (workerState.runtimeCompilerUrl) URL.revokeObjectURL(workerState.runtimeCompilerUrl)
        if (workerState.vendorUrl) URL.revokeObjectURL(workerState.vendorUrl)
        workerState.worker.terminate()
      }
    },
    invalidate(paths) {
      const invalidatedPaths = new Set(paths)
      for (const [key, entry] of fallbackCache.modules) {
        if (invalidatedPaths.has(entry.path)) fallbackCache.modules.delete(key)
      }
      for (const [key, entry] of fallbackCache.resources) {
        if (invalidatedPaths.has(entry.path)) fallbackCache.resources.delete(key)
      }
      workerState?.worker.postMessage({ paths: [...paths], type: 'invalidate' })
    },
  }

  async function compileOnMainThread(request: PreviewCompileRequest, signal?: AbortSignal) {
    await ensureMainThreadCompiler()
    const result = await compilePreviewRequest(request, {
      cache: fallbackCache,
      cssModuleServices,
      isCancelled: () => signal?.aborted === true,
    })
    if (signal?.aborted) throw new PreviewCompileCancelledError()
    return result
  }

  async function ensureMainThreadCompiler(): Promise<void> {
    try {
      getPreviewCompilerDependencies()
      return
    } catch {
      // 主线程 fallback 只在真正需要编译时加载 vendor。
    }

    if (!mainThreadCompilerPromise) {
      mainThreadCompilerPromise = (async () => {
        try {
          readRuntimeCompiler()
        } catch {
          const runtimeCompiler = resourceStore.read(runtimeCompilerPath)
          if (!runtimeCompiler || runtimeCompiler.content.kind !== 'text') {
            throw new Error(`未找到 LiteWiki Runtime Compiler：${runtimeCompilerPath}`)
          }
          executeClassicSource(runtimeCompiler.content.text, runtimeCompilerPath)
        }

        const vendor = resourceStore.read(previewCompilerVendorPath)
        if (!vendor || vendor.content.kind !== 'text') {
          throw new Error(`未找到 Preview Compiler Vendor：${previewCompilerVendorPath}`)
        }
        executeClassicSource(vendor.content.text, previewCompilerVendorPath)
        getPreviewCompilerDependencies()
      })().catch((error) => {
        mainThreadCompilerPromise = undefined
        throw error
      })
    }

    await mainThreadCompilerPromise
  }
}

function createPreviewWorkerState(
  resourceStore: ResourceStore,
): { runtimeCompilerUrl: string; shimUrl: string; url: string; vendorUrl: string; worker: Worker } | null {
  if (typeof Worker === 'undefined') return null
  const workerContent = resourceStore.read(previewWorkerPath)
  const shimContent = resourceStore.read(previewWorkerShimPath)
  const runtimeCompilerContent = resourceStore.read(runtimeCompilerPath)
  const vendorContent = resourceStore.read(previewCompilerVendorPath)
  if (
    !workerContent ||
    workerContent.content.kind !== 'text' ||
    !shimContent ||
    shimContent.content.kind !== 'text' ||
    !runtimeCompilerContent ||
    runtimeCompilerContent.content.kind !== 'text' ||
    !vendorContent ||
    vendorContent.content.kind !== 'text'
  )
    return null

  let url = ''
  let shimUrl = ''
  let runtimeCompilerUrl = ''
  let vendorUrl = ''
  let worker: Worker | undefined
  try {
    const isFileProtocol = typeof location !== 'undefined' && location.protocol === 'file:'
    if (!isFileProtocol) {
      shimUrl = URL.createObjectURL(new Blob([shimContent.content.text], { type: 'application/javascript' }))
      runtimeCompilerUrl = URL.createObjectURL(
        new Blob([runtimeCompilerContent.content.text], { type: 'application/javascript' }),
      )
      vendorUrl = URL.createObjectURL(new Blob([vendorContent.content.text], { type: 'application/javascript' }))
    }
    const workerSourceTemplate = workerContent.content.text
    const workerSource = isFileProtocol
      ? `${shimContent.content.text}\n${runtimeCompilerContent.content.text}\n${vendorContent.content.text}\n${replaceWorkerScriptUrls(workerSourceTemplate, '', '', '')}`
      : replaceWorkerScriptUrls(workerSourceTemplate, shimUrl, runtimeCompilerUrl, vendorUrl)
    url = URL.createObjectURL(new Blob([workerSource], { type: 'application/javascript' }))
    worker = new Worker(url, { name: 'lite-wiki-preview', type: 'classic' })
    worker.postMessage({
      records: collectPreviewWorkerRecords(resourceStore),
      type: 'initialize',
    } satisfies PreviewWorkerRequest)
    return {
      url,
      runtimeCompilerUrl,
      shimUrl,
      vendorUrl,
      worker,
    }
  } catch {
    worker?.terminate()
    for (const resourceUrl of [url, shimUrl, runtimeCompilerUrl, vendorUrl]) {
      if (resourceUrl) URL.revokeObjectURL(resourceUrl)
    }
    return null
  }
}

function replaceWorkerScriptUrls(
  source: string,
  shimUrl: string,
  runtimeCompilerUrl: string,
  vendorUrl: string,
): string {
  return source
    .replace('__LITE_WIKI_PREVIEW_WORKER_SHIM_URL__', shimUrl)
    .replace('__LITE_WIKI_RUNTIME_COMPILER_URL__', runtimeCompilerUrl)
    .replace('__LITE_WIKI_PREVIEW_COMPILER_VENDOR_URL__', vendorUrl)
}

function collectPreviewWorkerRecords(resourceStore: ResourceStore): RuntimeResourceRecord[] {
  const prefixes = [
    '$:/core/',
    '$:/plugins/@lite-wiki/css-modules/',
    '$:/plugins/@lite-wiki/preview/',
    '$:/plugins/@lite-wiki/wiki-domain/',
  ]
  const bootstrapPaths = new Set([
    previewWorkerPath,
    previewWorkerShimPath,
    previewCompilerVendorPath,
    runtimeCompilerPath,
  ])
  return resourceStore.readRecords().flatMap((record) => {
    if (
      bootstrapPaths.has(record.id) ||
      record.content.kind !== 'text' ||
      !prefixes.some((prefix) => record.id.startsWith(prefix))
    ) {
      return []
    }
    if (record.content.mimeType !== 'application/javascript' && record.content.mimeType !== 'text/javascript') return []
    return [
      {
        id: record.id,
        content: record.content,
        fields: record.fields,
        origin: record.origin,
        persistence: record.persistence,
      },
    ]
  })
}

function executeClassicSource(source: string, id: string): void {
  try {
    new Function(source)()
  } catch (error) {
    throw new Error(`Classic Script 执行失败：${id}`, { cause: error })
  }
}

function createPreviewDiagnosticError(diagnostic: PreviewDiagnostic): Error & PreviewDiagnostic {
  const error = new Error(diagnostic.message) as Error & PreviewDiagnostic
  Object.assign(error, diagnostic)
  return error
}
