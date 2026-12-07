import {
  isJavaScriptModule,
  isTextMimeType,
  iterateModuleRequests,
  mergeModuleAliasRecords,
  type ModuleResource,
  resolveModuleResourceId,
  runtimeCompilerResourceId,
  runtimeResolverAttributeKey
} from '@lite-wiki/runtime'
import type { StoreReader } from '../resources.ts'
import { getStoreResourceRaw, listStoreBundlesRaw, listStoreResourcesRaw } from '../store-internal.ts'
import type { PreviewCompileRequest, PreviewCompileResult, PreviewDiagnostic, PreviewRequest } from './compiler.ts'
import { collectContentModuleProviders, collectPreviewWorkerModuleIds } from './manifest.ts'
import { createRuntimeModuleWorker } from './module-worker.ts'
import type { PreviewWorkerRequest, PreviewWorkerResponse } from './worker.ts'

/** Core 自带的预览编译 Worker；入口与模块是构建期固定生成的 core 资源。 */
const previewWorkerName = 'lite-wiki-preview'
const previewWorkerEntryPath = '$:/core/preview/worker.js'
const previewCompilerPath = '$:/core/preview/compiler.js'
const bootstrapPaths = new Set([previewWorkerEntryPath, runtimeCompilerResourceId])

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
  let workerController = new AbortController()
  let workerGraph = collectPreviewWorkerRecords(resourceStore)
  let worker = createPreviewWorker(resourceStore, workerGraph, workerController.signal)
  let needsRestart = false
  const pendingRequests = new Map<number, PendingRequest>()
  const rejectPending = (error: unknown) => {
    for (const pending of pendingRequests.values()) pending.reject(error)
  }
  let nextRequestId = 1

  const bindWorker = () => {
    const signal = workerController.signal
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
        needsRestart = true
        workerController.abort()
        const error = event.error ?? createPreviewWorkerUnknownError(event.message)
        rejectPending(error)
      },
      { signal }
    )
  }
  bindWorker()
  resourceStore.subscribe(
    ({ changes, bundleIds }) => {
      if (needsRestart) return
      if (
        changes.some(
          ({ id, previous, next }) =>
            workerGraph.reachable.has(id) &&
            (previous?.content.data !== next?.content.data || previous?.content.mimeType !== next?.content.mimeType)
        ) ||
        (bundleIds.length > 0 && workerGraph.identity !== collectPreviewWorkerRecords(resourceStore).identity)
      ) {
        needsRestart = true
        workerController.abort()
        rejectPending(new PreviewCompileCancelledError())
      }
    },
    { signal }
  )
  signal.addEventListener(
    'abort',
    () => {
      rejectPending(new PreviewCompileCancelledError())
      workerController.abort()
    },
    { once: true }
  )

  return {
    compile(request, options) {
      const requestSignal = options?.signal
      if (signal.aborted || requestSignal?.aborted) return Promise.reject(new PreviewCompileCancelledError())
      if (needsRestart) {
        try {
          const nextController = new AbortController()
          const nextGraph = collectPreviewWorkerRecords(resourceStore)
          const nextWorker = createPreviewWorker(resourceStore, nextGraph, nextController.signal)
          workerController.abort()
          workerController = nextController
          worker = nextWorker
          workerGraph = nextGraph
          bindWorker()
          needsRestart = false
        } catch (error) {
          return Promise.reject(error)
        }
      }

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
            contentModules: collectContentModuleProviders(resourceStore),
            runtimeModules: listStoreResourcesRaw(resourceStore)
              .filter(({ content }) => isTextMimeType(content.mimeType))
              .map(({ id }) => id),
            runtimeAliases: listStoreBundlesRaw(resourceStore).flatMap(({ moduleAliases }) =>
              Object.keys(moduleAliases ?? {})
            )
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
  const workerContent = requireTextResource(resourceStore, previewWorkerEntryPath)
  const runtimeCompilerContent = requireTextResource(resourceStore, runtimeCompilerResourceId)
  return createRuntimeModuleWorker({
    bootstrapScripts: [{ source: runtimeCompilerContent }],
    initialization: { moduleAliases: graph.moduleAliases, records: graph.records },
    name: previewWorkerName,
    signal,
    workerSource: workerContent
  })
}

function collectPreviewWorkerRecords(resourceStore: StoreReader): PreviewWorkerGraph {
  const roots = [previewCompilerPath, ...collectPreviewWorkerModuleIds(resourceStore)].sort()
  const reachable = new Set(bootstrapPaths)
  const records: ModuleResource[] = []
  const aliases = new Map(
    Object.entries(mergeModuleAliasRecords(listStoreBundlesRaw(resourceStore).map((bundle) => bundle.moduleAliases)))
  )

  const usedAliases = new Map<string, string>()
  const catalog = {
    read: (id: string) => getStoreResourceRaw(resourceStore, id),
    resolve: (specifier: string) => {
      const id = aliases.get(specifier)
      if (!id) return null
      usedAliases.set(specifier, id)
      return getStoreResourceRaw(resourceStore, id)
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
  const resource = getStoreResourceRaw(resourceStore, id)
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
