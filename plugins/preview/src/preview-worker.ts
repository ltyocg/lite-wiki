import { createRecordCatalog, createRuntimeModuleLoader, type ModuleResource } from '@lite-wiki/runtime'
import type { PreviewDiagnostic, PreviewWorkerRequest, PreviewWorkerResponse } from './preview-types.ts'

const workerScope = globalThis as unknown as {
  [key: string]: unknown
  addEventListener(type: 'message', listener: (event: MessageEvent<PreviewWorkerRequest>) => void): void
  importScripts?: (url: string) => void
  postMessage(message: PreviewWorkerResponse): void
}
const previewCompilerPath = '$:/plugins/@lite-wiki/preview/preview-compiler.js'
const previewWorkerShimUrlKey = ['__LITE_WIKI_PREVIEW_', 'WORKER_SHIM_URL__'].join('')
const runtimeCompilerUrlKey = ['__LITE_WIKI_', 'RUNTIME_COMPILER_URL__'].join('')
const previewCompilerVendorKey = ['__LITE_WIKI_PREVIEW_', 'COMPILER_VENDOR_URL__'].join('')
const previewWorkerShimUrlValue = workerScope[previewWorkerShimUrlKey]
const runtimeCompilerUrlValue = workerScope[runtimeCompilerUrlKey]
const previewCompilerVendorValue = workerScope[previewCompilerVendorKey]
const previewWorkerShimUrl =
  typeof previewWorkerShimUrlValue === 'string' ? previewWorkerShimUrlValue : '__LITE_WIKI_PREVIEW_WORKER_SHIM_URL__'
const runtimeCompilerUrl =
  typeof runtimeCompilerUrlValue === 'string' ? runtimeCompilerUrlValue : '__LITE_WIKI_RUNTIME_COMPILER_URL__'
const previewCompilerVendorUrl =
  typeof previewCompilerVendorValue === 'string'
    ? previewCompilerVendorValue
    : '__LITE_WIKI_PREVIEW_COMPILER_VENDOR_URL__'

if (previewWorkerShimUrl && previewWorkerShimUrl !== '__LITE_WIKI_PREVIEW_WORKER_SHIM_URL__')
  workerScope.importScripts?.(previewWorkerShimUrl)
if (runtimeCompilerUrl && runtimeCompilerUrl !== '__LITE_WIKI_RUNTIME_COMPILER_URL__')
  workerScope.importScripts?.(runtimeCompilerUrl)
if (previewCompilerVendorUrl && previewCompilerVendorUrl !== '__LITE_WIKI_PREVIEW_COMPILER_VENDOR_URL__')
  workerScope.importScripts?.(previewCompilerVendorUrl)

const cancelledRequests = new Set<number>()
type PreviewCompilerModule = typeof import('./preview-compiler.ts')
let compilerModule: Pick<
  PreviewCompilerModule,
  'compilePreviewRequest' | 'createPreviewCompilerCache' | 'serializePreviewDiagnostic'
> | null = null
let cache: ReturnType<PreviewCompilerModule['createPreviewCompilerCache']> | null = null
let initialization: Promise<void> | null = null
let initializationError: unknown = null

function initialize(
  records: readonly ModuleResource[],
  moduleAliases?: Readonly<Record<string, string>>,
): Promise<void> {
  if (initialization) return initialization
  initialization = (async () => {
    const loader = createRuntimeModuleLoader(createRecordCatalog(records, { moduleAliases }))
    const module = (await loader.import(previewCompilerPath)) as unknown as PreviewCompilerModule
    if (
      !module ||
      typeof module.compilePreviewRequest !== 'function' ||
      typeof module.createPreviewCompilerCache !== 'function' ||
      typeof module.serializePreviewDiagnostic !== 'function'
    ) {
      throw new Error(`Preview 编译器没有提供有效的运行时模块：${previewCompilerPath}`)
    }
    compilerModule = module
    cache = module.createPreviewCompilerCache()
  })().catch((error) => {
    initializationError = error
  })
  return initialization
}

async function requireInitialized(): Promise<void> {
  if (!initialization) throw new Error('Preview Worker 尚未初始化。')
  await initialization
  if (initializationError) throw initializationError
}

workerScope.addEventListener('message', (event) => {
  const message = event.data

  if (message.type === 'initialize') {
    void initialize(message.records, message.moduleAliases)
    return
  }

  if (message.type === 'invalidate') {
    void invalidatePreviewCache(message.paths)
    return
  }

  if (message.type === 'cancel') {
    cancelledRequests.add(message.requestId)
    return
  }

  cancelledRequests.delete(message.requestId)
  void compileRequest(message)
})

async function invalidatePreviewCache(paths: readonly string[]): Promise<void> {
  try {
    await requireInitialized()
    const previewCache = cache!
    const invalidatedPaths = new Set(paths)
    for (const [key, entry] of previewCache.modules) {
      if (invalidatedPaths.has(entry.path)) previewCache.modules.delete(key)
    }
    for (const [key, entry] of previewCache.resources) {
      if (invalidatedPaths.has(entry.path)) previewCache.resources.delete(key)
    }
  } catch {
    // 初始化失败时，后续编译请求会返回同一个初始化错误。
  }
}

async function compileRequest(message: Extract<PreviewWorkerRequest, { type: 'compile' }>): Promise<void> {
  try {
    await requireInitialized()
    const compiler = compilerModule!
    const previewCache = cache!
    const result = await compiler.compilePreviewRequest(message.request, {
      cache: previewCache,
      isCancelled: () => cancelledRequests.has(message.requestId)
    })
    if (cancelledRequests.has(message.requestId)) {
      cancelledRequests.delete(message.requestId)
      return
    }
    workerScope.postMessage({ requestId: message.requestId, result, type: 'compiled' })
  } catch (error: unknown) {
    if (cancelledRequests.has(message.requestId)) {
      cancelledRequests.delete(message.requestId)
      return
    }
    workerScope.postMessage({
      diagnostic: compilerModule?.serializePreviewDiagnostic(error) ?? createWorkerDiagnostic(error),
      requestId: message.requestId,
      type: 'failed'
    })
  }
}

function createWorkerDiagnostic(error: unknown): PreviewDiagnostic {
  return {
    message: error instanceof Error ? error.message : String(error)
  }
}
