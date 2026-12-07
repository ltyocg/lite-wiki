import { type RuntimeModuleLoader } from '@lite-wiki/runtime'
import type { PreviewCompileRequest, PreviewCompileResult, PreviewDiagnostic } from './compiler.ts'
import { ModuleReadiness, type RuntimeModuleWorkerInitializeMessage } from './module-worker.ts'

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
const previewCompilerPath = '$:/core/preview/compiler.js'

const activeRequests = new Set<number>()
const cancelledRequests = new Set<number>()
type PreviewCompilerModule = typeof import('./compiler.ts')
let compilerModule: Pick<
  PreviewCompilerModule,
  'compilePreviewRequest' | 'createPreviewCompilerCache' | 'serializePreviewDiagnostic'
> | null = null
let cache: ReturnType<PreviewCompilerModule['createPreviewCompilerCache']> | null = null
let moduleLoader: RuntimeModuleLoader | null = null
const contentModuleProviders = new Map<string, Promise<unknown>>()
const readiness = new ModuleReadiness()

workerScope.addEventListener('message', (event) => {
  const message = event.data

  if (message.type === 'initialize') {
    readiness.startInitialization(message, async (loader) => {
      moduleLoader = loader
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

  if (message.type === 'cancel') {
    if (activeRequests.has(message.requestId)) cancelledRequests.add(message.requestId)
    return
  }

  cancelledRequests.delete(message.requestId)
  activeRequests.add(message.requestId)
  void compileRequest(message)
})

/** 只缓存提供函数，不共享请求快照；默认导出由编译器校验。 */
function loadContentModules(moduleId: string): Promise<unknown> {
  const existing = contentModuleProviders.get(moduleId)
  if (existing) return existing

  const pending = (async () => {
    await readiness.requireInitialized()
    return (await moduleLoader!.import(moduleId)).default
  })()
  contentModuleProviders.set(moduleId, pending)
  return pending
}

async function compileRequest(message: Extract<PreviewWorkerRequest, { type: 'compile' }>): Promise<void> {
  try {
    await readiness.requireInitialized()
    const compiler = compilerModule!
    const previewCache = cache!
    const result = await compiler.compilePreviewRequest(message.request, {
      cache: previewCache,
      isCancelled: () => cancelledRequests.has(message.requestId),
      loadContentModules
    })
    if (cancelledRequests.has(message.requestId)) return
    workerScope.postMessage({ requestId: message.requestId, result, type: 'compiled' })
  } catch (error: unknown) {
    if (cancelledRequests.has(message.requestId)) return
    workerScope.postMessage({
      diagnostic: compilerModule?.serializePreviewDiagnostic(error) ?? {
        message: error instanceof Error ? error.message : String(error)
      },
      requestId: message.requestId,
      type: 'failed'
    })
  } finally {
    activeRequests.delete(message.requestId)
    cancelledRequests.delete(message.requestId)
  }
}
