import type { StoreReader } from '@lite-wiki/core'
import {
  isJavaScriptModule,
  isTextMimeType,
  iterateModuleRequests,
  type ModuleResource,
  resolveModuleResourceId,
  runtimeCompilerResourceId,
  runtimeResolverAttributeKey
} from '@lite-wiki/runtime'
import { createPreviewCatalog, type PreviewCatalog } from './catalog.ts'
import type { PreviewCompileRequest, PreviewCompileResult, PreviewDiagnostic, PreviewRequest } from './compiler.ts'
import { createRuntimeModuleWorker } from './module-worker.ts'
import { compilerId, type PreviewWorkerRequest, type PreviewWorkerResponse, workerEntryId } from './worker-protocol.ts'

const bootstrapPaths = new Set([workerEntryId, runtimeCompilerResourceId])

export class PreviewCompileCancelledError extends Error {
  constructor() {
    super('Preview compile cancelled.')
    this.name = 'PreviewCompileCancelledError'
  }
}

export type PreviewEngine = {
  compile(request: PreviewRequest, options?: { signal?: AbortSignal }): Promise<PreviewCompileResult>
}

type PendingRequest = {
  reject: (error: unknown) => void
  resolve: (result: PreviewCompileResult) => void
}

export function createPreviewEngine(resourceStore: StoreReader, { signal }: { signal: AbortSignal }): PreviewEngine {
  signal.throwIfAborted()
  let catalog: PreviewCatalog | undefined
  let running: { worker: Worker; graph: PreviewWorkerGraph; controller: AbortController } | undefined
  const pendingRequests = new Map<number, PendingRequest>()
  let nextRequestId = 1

  const stopWorker = (error: Error) => {
    running?.controller.abort()
    running = undefined
    for (const pending of pendingRequests.values()) pending.reject(error)
  }
  const startWorker = (catalog: PreviewCatalog) => {
    const controller = new AbortController()
    const graph = collectPreviewWorkerRecords(resourceStore, catalog)
    const worker = createPreviewWorker(resourceStore, graph, controller.signal)
    const signal = controller.signal
    worker.addEventListener(
      'message',
      (event: MessageEvent<PreviewWorkerResponse>) => {
        const message = event.data
        if (message.type === 'compiled') {
          pendingRequests.get(message.requestId)?.resolve(message.result)
        } else {
          pendingRequests.get(message.requestId)?.reject(createPreviewDiagnosticError(message.diagnostic))
        }
      },
      { signal }
    )
    worker.addEventListener(
      'error',
      (event: ErrorEvent) => {
        stopWorker(event.error ?? createPreviewWorkerUnknownError(event.message))
      },
      { signal }
    )
    return (running = { worker, controller, graph })
  }
  resourceStore.subscribe(
    (event) => {
      if (!catalog) return
      const metadataChanged = catalog.update(event)
      const graph = running?.graph
      if (
        graph &&
        (event.changes.some(
          ({ id, previous, next }) =>
            graph.reachable.has(id) &&
            (previous?.content.data !== next?.content.data || previous?.content.mimeType !== next?.content.mimeType)
        ) ||
          (metadataChanged && graph.identity !== collectPreviewWorkerRecords(resourceStore, catalog).identity))
      ) {
        stopWorker(new PreviewCompileCancelledError())
      }
    },
    { signal }
  )
  signal.addEventListener(
    'abort',
    () => {
      stopWorker(new PreviewCompileCancelledError())
      catalog = undefined
    },
    { once: true }
  )

  return {
    async compile(request, options) {
      const requestSignal = options?.signal
      if (signal.aborted || requestSignal?.aborted) throw new PreviewCompileCancelledError()
      const directory = (catalog ??= createPreviewCatalog(resourceStore))
      const { worker } = running ?? startWorker(directory)
      const requestId = nextRequestId
      nextRequestId += 1
      return new Promise<PreviewCompileResult>((resolve, reject) => {
        const cleanup = () => {
          pendingRequests.delete(requestId)
          requestSignal?.removeEventListener('abort', handleAbort)
        }
        const rejectResult = (error: unknown) => {
          cleanup()
          reject(error)
        }
        const handleAbort = () => {
          rejectResult(new PreviewCompileCancelledError())
          worker.postMessage({ requestId, type: 'cancel' } satisfies PreviewWorkerRequest)
        }

        pendingRequests.set(requestId, {
          reject: rejectResult,
          resolve(result) {
            cleanup()
            resolve(result)
          }
        })
        requestSignal?.addEventListener('abort', handleAbort, { once: true })
        try {
          const compileRequest: PreviewCompileRequest = {
            ...request,
            contentModules: directory.providers,
            runtimeModules: [...directory.runtimeModules],
            runtimeAliases: Object.keys(directory.aliases)
          }
          worker.postMessage({ request: compileRequest, requestId, type: 'compile' } satisfies PreviewWorkerRequest)
        } catch (error) {
          rejectResult(error)
        }
      })
    }
  }
}

type PreviewWorkerGraph = {
  identity: string
  moduleAliases: Readonly<Record<string, string>>
  reachable: ReadonlySet<string>
  records: readonly ModuleResource[]
}

function createPreviewWorker(resourceStore: StoreReader, graph: PreviewWorkerGraph, signal: AbortSignal): Worker {
  const workerContent = requireTextResource(resourceStore, workerEntryId)
  const runtimeCompilerContent = requireTextResource(resourceStore, runtimeCompilerResourceId)
  return createRuntimeModuleWorker({
    bootstrapScripts: [{ source: runtimeCompilerContent }],
    initialization: { moduleAliases: graph.moduleAliases, records: graph.records },
    name: 'lite-wiki-preview',
    signal,
    workerSource: workerContent
  })
}

function collectPreviewWorkerRecords(resourceStore: StoreReader, directory: PreviewCatalog): PreviewWorkerGraph {
  const roots = [compilerId, ...Object.values(directory.providers)].sort()
  const reachable = new Set(bootstrapPaths)
  const records: ModuleResource[] = []
  const usedAliases = new Map<string, string>()
  const catalog = {
    read: (id: string) => resourceStore.getResource(id),
    resolve: (specifier: string) => {
      const id = Object.hasOwn(directory.aliases, specifier) ? directory.aliases[specifier] : undefined
      if (!id) return null
      usedAliases.set(specifier, id)
      return resourceStore.getResource(id)
    }
  }
  const visit = (id: string) => {
    if (reachable.has(id)) return
    reachable.add(id)
    const record = catalog.read(id)
    if (!record || !isTextMimeType(record.content.mimeType)) return
    records.push({ id, content: record.content })
    const { data, mimeType } = record.content
    if (!isJavaScriptModule(mimeType)) return
    for (const { attributes, specifier } of iterateModuleRequests(data)) {
      const target =
        attributes[runtimeResolverAttributeKey] === undefined
          ? resolveModuleResourceId(catalog, id, specifier, attributes.type !== undefined)
          : specifier
      if (target) visit(target)
    }
  }
  // 静态和字面量动态导入都属于闭包；未被 Worker 引用的浏览器模块不跨线程传输。
  for (const id of roots) visit(id)
  const moduleAliases = Object.fromEntries([...usedAliases].sort(([left], [right]) => left.localeCompare(right)))
  return {
    identity: JSON.stringify([roots, records.map(({ id }) => id), moduleAliases]),
    moduleAliases,
    reachable,
    records
  }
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
