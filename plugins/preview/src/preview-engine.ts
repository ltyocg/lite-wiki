import { createPluginResourcePath, type DependencyResourceBundle, type StoreReader } from '@lite-wiki/core'
import { createRuntimeWorker, isTextMimeType, type ModuleResource, type RuntimeWorker } from '@lite-wiki/runtime'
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
const runtimeCompilerPath = '$:/core/compiler.js'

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

export function createPreviewEngine(resourceStore: StoreReader): PreviewEngine {
  const workerState = createPreviewWorkerState(resourceStore)
  const pendingRequests = new Map<number, PendingRequest>()
  let nextRequestId = 1

  workerState.worker.addEventListener('message', (event: MessageEvent<PreviewWorkerResponse>) => {
    const message = event.data
    if (message.type === 'compiled') {
      pendingRequests.get(message.requestId)?.resolve(message.result)
    } else {
      pendingRequests.get(message.requestId)?.reject(createPreviewDiagnosticError(message.diagnostic))
    }
    pendingRequests.delete(message.requestId)
  })
  workerState.worker.addEventListener('error', (event) => {
    const error = event.error ?? new Error(event.message || '预览 Worker 发生未知错误。')
    for (const pending of pendingRequests.values()) pending.reject(error)
    pendingRequests.clear()
  })

  return {
    compile(request, options) {
      const signal = options?.signal
      if (signal?.aborted) return Promise.reject(new PreviewCompileCancelledError())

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
          resolve: resolveResult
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
      workerState.dispose()
    },
    invalidate(paths) {
      workerState.worker.postMessage({ paths: [...paths], type: 'invalidate' })
    }
  }
}

function createPreviewWorkerState(resourceStore: StoreReader): RuntimeWorker {
  const workerContent = requireTextResource(resourceStore, previewWorkerPath)
  const shimContent = requireTextResource(resourceStore, previewWorkerShimPath)
  const runtimeCompilerContent = requireTextResource(resourceStore, runtimeCompilerPath)
  const vendorContent = requireTextResource(resourceStore, previewCompilerVendorPath)
  let runtimeWorker: RuntimeWorker | undefined
  try {
    runtimeWorker = createRuntimeWorker({
      bootstrapScripts: [
        {
          placeholder: '__LITE_WIKI_PREVIEW_WORKER_SHIM_URL__',
          source: shimContent
        },
        {
          placeholder: '__LITE_WIKI_RUNTIME_COMPILER_URL__',
          source: runtimeCompilerContent
        },
        {
          placeholder: '__LITE_WIKI_PREVIEW_COMPILER_VENDOR_URL__',
          source: vendorContent
        }
      ],
      name: 'lite-wiki-preview',
      workerSource: workerContent
    })
    const workerResources = collectPreviewWorkerRecords(resourceStore)
    runtimeWorker.worker.postMessage({
      moduleAliases: workerResources.moduleAliases,
      records: workerResources.records,
      type: 'initialize'
    } satisfies PreviewWorkerRequest)
    return runtimeWorker
  } catch (error) {
    runtimeWorker?.dispose()
    throw error
  }
}

function collectPreviewWorkerRecords(resourceStore: StoreReader): {
  moduleAliases: Readonly<Record<string, string>>
  records: ModuleResource[]
} {
  const prefixes = [
    '$:/core/',
    '$:/plugins/@lite-wiki/css-modules/',
    '$:/plugins/@lite-wiki/preview/',
    '$:/plugins/@lite-wiki/wiki-domain/'
  ]
  const bootstrapPaths = new Set([
    previewWorkerPath,
    previewWorkerShimPath,
    previewCompilerVendorPath,
    runtimeCompilerPath
  ])
  const moduleAliases: Record<string, string> = {}
  for (const bundle of resourceStore.listBundles()) {
    if (bundle.bundleType !== 'dependency') continue
    const dependencyBundle = bundle as DependencyResourceBundle
    for (const [moduleAlias, resourceId] of Object.entries(dependencyBundle.moduleAliases)) {
      if (Object.hasOwn(moduleAliases, moduleAlias) && moduleAliases[moduleAlias] !== resourceId) {
        throw new Error('Dependency module alias conflict: ' + moduleAlias)
      }
      moduleAliases[moduleAlias] = resourceId
    }
  }

  const records = resourceStore.listResources().flatMap((record) => {
    if (
      bootstrapPaths.has(record.id) ||
      !isTextMimeType(record.content.mimeType) ||
      (!record.id.startsWith('$:/dependencies/') && !prefixes.some((prefix) => record.id.startsWith(prefix)))
    ) {
      return []
    }
    if (record.content.mimeType !== 'application/javascript' && record.content.mimeType !== 'text/javascript') return []
    return [
      {
        id: record.id,
        content: { mimeType: record.content.mimeType, data: record.content.data },
      }
    ]
  })
  return { moduleAliases, records }
}

function requireTextResource(resourceStore: StoreReader, id: string): string {
  const resource = resourceStore.getResource(id)
  if (!resource || !isTextMimeType(resource.content.mimeType)) throw new Error(`未找到 Preview Worker 资源：${id}`)
  return resource.content.data
}

function createPreviewDiagnosticError(diagnostic: PreviewDiagnostic): Error & PreviewDiagnostic {
  const error = new Error(diagnostic.message) as Error & PreviewDiagnostic
  Object.assign(error, diagnostic)
  return error
}
