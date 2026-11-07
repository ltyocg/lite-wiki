import {
  createRuntimeModuleWorkerRuntime,
  type RuntimeModuleLoader,
  type RuntimeModuleWorkerInitializeMessage
} from '@lite-wiki/runtime'
import type {
  PreviewCompileRequest,
  PreviewCompileResult,
  PreviewContentHandler,
  PreviewDependencyResolver,
  PreviewDiagnostic
} from './compiler.ts'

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

const cancelledRequests = new Set<number>()
type PreviewCompilerModule = typeof import('./compiler.ts')
let compilerModule: Pick<
  PreviewCompilerModule,
  'compilePreviewRequest' | 'createPreviewCompilerCache' | 'serializePreviewDiagnostic'
> | null = null
let cache: ReturnType<PreviewCompilerModule['createPreviewCompilerCache']> | null = null
let moduleLoader: RuntimeModuleLoader | null = null
/** handler 模块按 ResourceId 缓存；Worker 重建时自然清空。 */
const contentHandlers = new Map<string, Promise<PreviewContentHandler>>()
const dependencyResolvers = new Map<string, Promise<PreviewDependencyResolver>>()
const moduleWorker = createRuntimeModuleWorkerRuntime()

workerScope.addEventListener('message', (event) => {
  const message = event.data

  if (message.type === 'initialize') {
    moduleWorker.initialize(message, async (loader) => {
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
    cancelledRequests.add(message.requestId)
    return
  }

  cancelledRequests.delete(message.requestId)
  void compileRequest(message)
})

/** 按 ResourceId 经 Runtime 模块加载器解析内容编译 handler，并做导出形状校验。 */
function loadContentHandler(moduleId: string): Promise<PreviewContentHandler> {
  const existing = contentHandlers.get(moduleId)
  if (existing) return existing

  const pending = (async () => {
    await moduleWorker.requireInitialized()
    const handler = (await moduleLoader!.import(moduleId)) as unknown as PreviewContentHandler
    if (!handler || typeof handler.compile !== 'function') {
      throw new Error(`Content handler did not provide a valid runtime module: ${moduleId}`)
    }
    return handler
  })()
  contentHandlers.set(moduleId, pending)
  return pending
}

/** 按 ResourceId 经 Runtime 模块加载器解析依赖解析模块，并做导出形状校验。 */
function loadDependencyResolver(moduleId: string): Promise<PreviewDependencyResolver> {
  const existing = dependencyResolvers.get(moduleId)
  if (existing) return existing

  const pending = (async () => {
    await moduleWorker.requireInitialized()
    const resolver = (await moduleLoader!.import(moduleId)) as unknown as PreviewDependencyResolver
    if (!resolver || typeof resolver.resolveDependency !== 'function') {
      throw new Error(`Dependency resolver did not provide a valid runtime module: ${moduleId}`)
    }
    return resolver
  })()
  dependencyResolvers.set(moduleId, pending)
  return pending
}

async function compileRequest(message: Extract<PreviewWorkerRequest, { type: 'compile' }>): Promise<void> {
  try {
    await moduleWorker.requireInitialized()
    const compiler = compilerModule!
    const previewCache = cache!
    const result = await compiler.compilePreviewRequest(message.request, {
      cache: previewCache,
      isCancelled: () => cancelledRequests.has(message.requestId),
      loadContentHandler,
      loadDependencyResolver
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
