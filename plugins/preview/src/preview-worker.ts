import { createRuntimeModuleWorkerRuntime, type RuntimeModuleWorkerInitializeMessage } from '@lite-wiki/runtime'
import type { PreviewCompileRequest, PreviewCompileResult, PreviewDiagnostic } from './preview-compiler.ts'

export type PreviewWorkerRequest =
  | RuntimeModuleWorkerInitializeMessage
  | {
  request: PreviewCompileRequest
  requestId: number
  type: 'compile'
}
  | {
  requestId: number
  type: 'cancel'
}
  | {
  paths: string[]
  type: 'invalidate'
}

export type PreviewWorkerResponse =
  | {
  requestId: number
  result: PreviewCompileResult
  type: 'compiled'
}
  | {
  diagnostic: PreviewDiagnostic
  requestId: number
  type: 'failed'
}

const workerScope = globalThis as unknown as {
  addEventListener(type: 'message', listener: (event: MessageEvent<PreviewWorkerRequest>) => void): void
  postMessage(message: PreviewWorkerResponse): void
}
const previewCompilerPath = '$:/plugins/@lite-wiki/preview/preview-compiler.js'

const cancelledRequests = new Set<number>()
type PreviewCompilerModule = typeof import('./preview-compiler.ts')
let compilerModule: Pick<
  PreviewCompilerModule,
  'compilePreviewRequest' | 'createPreviewCompilerCache' | 'serializePreviewDiagnostic'
> | null = null
let cache: ReturnType<PreviewCompilerModule['createPreviewCompilerCache']> | null = null
const moduleWorker = createRuntimeModuleWorkerRuntime()

workerScope.addEventListener('message', (event) => {
  const message = event.data

  if (message.type === 'initialize') {
    moduleWorker.initialize(message, async (loader) => {
      const module = (await loader.import(previewCompilerPath)) as unknown as PreviewCompilerModule
      if (
        !module ||
        typeof module.compilePreviewRequest !== 'function' ||
        typeof module.createPreviewCompilerCache !== 'function' ||
        typeof module.serializePreviewDiagnostic !== 'function'
      ) {
        throw new Error(`Preview compiler did not provide a valid runtime module: ${previewCompilerPath}`)
      }
      compilerModule = module
      cache = module.createPreviewCompilerCache()
    })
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
    await moduleWorker.requireInitialized()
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
    await moduleWorker.requireInitialized()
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
