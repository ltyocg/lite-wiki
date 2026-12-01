import { isTextMimeType, type ModuleResource, runtimeCompilerResourceId } from '@lite-wiki/runtime'
import { type DependencyResourceBundle, isPluginResourceBundle, type StoreReader } from '../resources.ts'
import type { PreviewCompileRequest, PreviewCompileResult, PreviewDiagnostic } from './compiler.ts'
import { collectPreviewWorkerModuleIds } from './manifest.ts'
import { createRuntimeModuleWorker, type RuntimeWorker } from './module-worker.ts'
import type { PreviewWorkerRequest, PreviewWorkerResponse } from './worker.ts'

/** Core 自带的预览编译 Worker；入口与模块是构建期固定生成的 core 资源。 */
const previewWorkerName = 'lite-wiki-preview'
const previewWorkerEntryPath = '$:/core/preview/worker.js'

export class PreviewCompileCancelledError extends Error {
  constructor() {
    super('Preview compile cancelled.')
    this.name = 'PreviewCompileCancelledError'
  }
}

export type PreviewEngine = {
  compile(request: PreviewCompileRequest, options?: { signal?: AbortSignal }): Promise<PreviewCompileResult>
  dispose(): void
}

type PendingRequest = {
  reject: (error: unknown) => void
  resolve: (result: PreviewCompileResult) => void
}

export function createPreviewEngine(resourceStore: StoreReader, options: { signal?: AbortSignal } = {}): PreviewEngine {
  options?.signal?.throwIfAborted()
  let workerState = createPreviewWorkerState(resourceStore)
  const controller = new AbortController()
  let disposed = false
  let needsRestart = false
  const readAliases = () => JSON.stringify(collectPreviewWorkerRecords(resourceStore).moduleAliases)
  let aliases = readAliases()
  /** 声明 contentTypes 或 dependencyResolver 的插件整段前缀；这些插件的 JS 资源变化需要重启 Worker。 */
  const readHandlerPrefixes = () => collectPreviewWorkerModulePluginPrefixes(resourceStore)
  let handlerPrefixes = readHandlerPrefixes()
  const pendingRequests = new Map<number, PendingRequest>()
  let nextRequestId = 1

  let bindController = new AbortController()
  const bindWorker = () => {
    workerState.worker.addEventListener(
      'message',
      (event: MessageEvent<PreviewWorkerResponse>) => {
        const message = event.data
        if (message.type === 'compiled') {
          pendingRequests.get(message.requestId)?.resolve(message.result)
        } else {
          pendingRequests.get(message.requestId)?.reject(createPreviewDiagnosticError(message.diagnostic))
        }
        pendingRequests.delete(message.requestId)
      },
      { signal: bindController.signal }
    )
    workerState.worker.addEventListener(
      'error',
      (event: ErrorEvent) => {
        const error = event.error ?? createPreviewWorkerUnknownError(event.message)
        for (const pending of pendingRequests.values()) pending.reject(error)
        pendingRequests.clear()
      },
      { signal: bindController.signal }
    )
  }
  bindWorker()
  resourceStore.subscribe(
    ({ changes, bundleIds }) => {
      const nextAliases = bundleIds.length > 0 ? readAliases() : aliases
      const nextHandlerPrefixes = bundleIds.length > 0 ? readHandlerPrefixes() : handlerPrefixes
      if (
        nextAliases !== aliases ||
        JSON.stringify(nextHandlerPrefixes) !== JSON.stringify(handlerPrefixes) ||
        changes.some(
          ({ id, previous, next }) =>
            (id.startsWith('$:/dependencies/') ||
              id.startsWith('$:/core/') ||
              nextHandlerPrefixes.some((prefix) => id.startsWith(prefix))) &&
            [previous?.content.mimeType, next?.content.mimeType].some(
              (mimeType) => mimeType === 'application/javascript'
            ) &&
            (previous?.content.data !== next?.content.data || previous?.content.mimeType !== next?.content.mimeType)
        )
      ) {
        needsRestart = true
        for (const pending of pendingRequests.values()) pending.reject(new PreviewCompileCancelledError())
        pendingRequests.clear()
      }
      aliases = nextAliases
      handlerPrefixes = nextHandlerPrefixes
    },
    { signal: controller.signal }
  )

  const engine: PreviewEngine = {
    compile(request, options) {
      if (disposed) return Promise.reject(new Error('Preview Engine has been disposed.'))
      if (needsRestart) {
        try {
          const nextWorker = createPreviewWorkerState(resourceStore)
          bindController.abort()
          bindController = new AbortController()
          workerState.dispose()
          workerState = nextWorker
          bindWorker()
          needsRestart = false
        } catch (error) {
          return Promise.reject(error)
        }
      }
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
      if (disposed) return
      disposed = true
      controller.abort()
      for (const pending of pendingRequests.values()) pending.reject(new PreviewCompileCancelledError())
      pendingRequests.clear()
      workerState.dispose()
    }
  }
  options?.signal?.addEventListener('abort', () => engine.dispose(), { once: true })
  return engine
}

function createPreviewWorkerState(resourceStore: StoreReader): RuntimeWorker {
  const workerContent = requireTextResource(resourceStore, previewWorkerEntryPath)
  const runtimeCompilerContent = requireTextResource(resourceStore, runtimeCompilerResourceId)
  const workerResources = collectPreviewWorkerRecords(resourceStore)
  return createRuntimeModuleWorker({
    bootstrapScripts: [{ source: runtimeCompilerContent }],
    initialization: { moduleAliases: workerResources.moduleAliases, records: workerResources.records },
    name: previewWorkerName,
    workerSource: workerContent
  })
}

function collectPreviewWorkerRecords(resourceStore: StoreReader): {
  moduleAliases: Readonly<Record<string, string>>
  records: ModuleResource[]
} {
  // 预览编译核心、各内容编译 handler 与依赖解析模块均构建为自包含单文件（external: []、codeSplitting: false），
  // 跨包导入会内联进产物，因此 records 只需要 core、依赖别名表和按声明收集的 worker 模块。
  const prefixes = ['$:/core/']
  const workerModuleIds = collectPreviewWorkerModuleIds(resourceStore)
  const bootstrapPaths = new Set([previewWorkerEntryPath, runtimeCompilerResourceId])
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
      (!workerModuleIds.has(record.id) &&
        !record.id.startsWith('$:/dependencies/') &&
        !prefixes.some((prefix) => record.id.startsWith(prefix)))
    ) {
      return []
    }
    if (!['application/javascript', 'text/typescript', 'text/ts', 'text/tsx'].includes(record.content.mimeType))
      return []
    return [
      {
        id: record.id,
        content: { mimeType: record.content.mimeType, data: record.content.data }
      }
    ]
  })
  return { moduleAliases, records }
}

/** 声明了 contentTypes 或 dependencyResolver 的插件整段前缀，按 id 排序保证比较稳定。 */
function collectPreviewWorkerModulePluginPrefixes(resourceStore: StoreReader): string[] {
  const prefixes: string[] = []
  for (const bundle of resourceStore.listBundles()) {
    if (!isPluginResourceBundle(bundle)) continue
    if ((bundle.manifest.contentTypes ?? []).length > 0 || bundle.manifest.dependencyResolver !== undefined) {
      prefixes.push(`$:/plugins/${bundle.manifest.id}/`)
    }
  }
  return prefixes.toSorted()
}

function requireTextResource(resourceStore: StoreReader, id: string): string {
  const resource = resourceStore.getResource(id)
  if (!resource || !isTextMimeType(resource.content.mimeType)) {
    throw new Error(`Preview Worker resource not found: ${id}`)
  }
  return resource.content.data
}

function createPreviewDiagnosticError(diagnostic: PreviewDiagnostic): Error & PreviewDiagnostic {
  const error = new Error(diagnostic.message) as Error & PreviewDiagnostic
  Object.assign(error, diagnostic)
  return error
}

function createPreviewWorkerUnknownError(message: string | undefined): Error & PreviewDiagnostic {
  const error = new Error(message || 'Preview worker failed.') as Error & PreviewDiagnostic
  error.translationKey = '@lite-wiki/core:previewWorkerUnknownError'
  return error
}
