import { type DependencyResourceBundle, type PluginWorker, type StoreReader } from '@lite-wiki/core'
import { createRuntimeModuleWorker, isTextMimeType, type ModuleResource, type RuntimeWorker } from '@lite-wiki/runtime'
import type { PreviewCompileRequest, PreviewCompileResult, PreviewDiagnostic } from './preview-compiler.ts'
import type { PreviewWorkerRequest, PreviewWorkerResponse } from './preview-worker.ts'

const runtimeCompilerPath = '$:/core/compiler.js'

export class PreviewCompileCancelledError extends Error {
  constructor() {
    super('Preview compile cancelled.')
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
  resourceStore: StoreReader,
  options: { signal?: AbortSignal; worker: PluginWorker }
): PreviewEngine {
  options?.signal?.throwIfAborted()
  const workerDefinition = options.worker
  let workerState = createPreviewWorkerState(resourceStore, workerDefinition)
  const controller = new AbortController()
  let disposed = false
  let needsRestart = false
  const readAliases = () => JSON.stringify(collectPreviewWorkerRecords(resourceStore, workerDefinition).moduleAliases)
  let aliases = readAliases()
  const pendingRequests = new Map<number, PendingRequest>()
  let nextRequestId = 1

  const onMessage = (event: MessageEvent<PreviewWorkerResponse>) => {
    const message = event.data
    if (message.type === 'compiled') {
      pendingRequests.get(message.requestId)?.resolve(message.result)
    } else {
      pendingRequests.get(message.requestId)?.reject(createPreviewDiagnosticError(message.diagnostic))
    }
    pendingRequests.delete(message.requestId)
  }
  const onError = (event: ErrorEvent) => {
    const error = event.error ?? createPreviewWorkerUnknownError(event.message)
    for (const pending of pendingRequests.values()) pending.reject(error)
    pendingRequests.clear()
  }
  const bindWorker = () => {
    workerState.worker.addEventListener('message', onMessage)
    workerState.worker.addEventListener('error', onError)
  }
  bindWorker()
  resourceStore.subscribe(
    {},
    ({ changes, bundleIds }) => {
      const nextAliases = bundleIds.length > 0 ? readAliases() : aliases
      if (
        nextAliases !== aliases ||
        changes.some(
          ({ id, previous, next }) =>
            (id.startsWith('$:/dependencies/') ||
              id.startsWith('$:/core/') ||
              id.startsWith('$:/plugins/@lite-wiki/preview/') ||
              id.startsWith('$:/plugins/@lite-wiki/css-modules/') ||
              id.startsWith('$:/plugins/@lite-wiki/wiki-domain/')) &&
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
    },
    { signal: controller.signal }
  )

  const engine: PreviewEngine = {
    compile(request, options) {
      if (disposed) return Promise.reject(new Error('Preview Engine has been disposed.'))
      if (needsRestart) {
        try {
          const nextWorker = createPreviewWorkerState(resourceStore, workerDefinition)
          workerState.worker.removeEventListener('message', onMessage)
          workerState.worker.removeEventListener('error', onError)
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
    },
    invalidate(paths) {
      if (disposed) return
      workerState.worker.postMessage({ paths: [...paths], type: 'invalidate' })
    }
  }
  options?.signal?.addEventListener('abort', () => engine.dispose(), { once: true })
  return engine
}

function createPreviewWorkerState(resourceStore: StoreReader, definition: PluginWorker): RuntimeWorker {
  const workerContent = requireTextResource(resourceStore, definition.entry)
  const bootstrap = (definition.bootstrap ?? []).map((id) => ({ source: requireTextResource(resourceStore, id) }))
  const runtimeCompilerContent = requireTextResource(resourceStore, runtimeCompilerPath)
  const workerResources = collectPreviewWorkerRecords(resourceStore, definition)
  return createRuntimeModuleWorker({
    bootstrapScripts: [...bootstrap.slice(0, 1), { source: runtimeCompilerContent }, ...bootstrap.slice(1)],
    initialization: { moduleAliases: workerResources.moduleAliases, records: workerResources.records },
    name: definition.name,
    workerSource: workerContent
  })
}

function collectPreviewWorkerRecords(
  resourceStore: StoreReader,
  definition: PluginWorker
): {
  moduleAliases: Readonly<Record<string, string>>
  records: ModuleResource[]
} {
  // preview-compiler 构建为自包含单文件（external: []、codeSplitting: false），
  // @lite-wiki/react/jsx 等跨插件导入会内联进产物，因此前缀表无需包含 react 插件。
  const prefixes = [
    '$:/core/',
    '$:/plugins/@lite-wiki/css-modules/',
    '$:/plugins/@lite-wiki/preview/',
    '$:/plugins/@lite-wiki/wiki-domain/'
  ]
  const bootstrapPaths = new Set([definition.entry, ...(definition.bootstrap ?? []), runtimeCompilerPath])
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
  error.translationKey = '@lite-wiki/preview:previewWorkerUnknownError'
  return error
}
