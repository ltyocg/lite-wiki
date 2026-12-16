import { type ApplicationModuleLoader, isPluginResourceBundle, type StoreReader } from '@lite-wiki/core'
import { createRecordCatalog } from '@lite-wiki/runtime'
import { createContentCatalog } from './catalog.ts'
import type { ContentCompileRequest, ContentCompileResult, ContentRequest } from './compiler.ts'
import { type CompileOutcome, createTask } from './task.ts'

export type ContentCompiler = {
  compile(request: ContentRequest, options?: { signal?: AbortSignal }): Promise<ContentCompileResult>
}

type Run = ReturnType<typeof createTask>
const workerId = '@lite-wiki/worker-executor'

export function createContentCompiler(
  { resourceStore, moduleLoader }: { resourceStore: StoreReader; moduleLoader: ApplicationModuleLoader },
  { signal }: { signal: AbortSignal }
): ContentCompiler {
  signal.throwIfAborted()
  const directory = createContentCatalog(resourceStore)
  resourceStore.subscribe(
    (event) => {
      directory.update(event)
    },
    { signal }
  )
  let localTask: Run | undefined
  let backend: Promise<Run> | undefined

  function local(input: ContentCompileRequest, requestSignal: AbortSignal) {
    if (!localTask) {
      const scope = moduleLoader.createScope(createRecordCatalog([]))
      signal.addEventListener('abort', () => void scope.close().catch(console.error), { once: true })
      localTask = createTask(scope)
    }
    // 与 postMessage 一样隔离请求快照；主线程提供者也不持有编辑器对象。
    return localTask(structuredClone(input), requestSignal)
  }

  async function selectBackend(): Promise<Run> {
    const plugin = resourceStore.getBundle(`$:/plugins/${workerId}`)
    if (!plugin || !isPluginResourceBundle(plugin) || !plugin.enabled || typeof Worker !== 'function') return local
    try {
      const { createWorkerExecutor, WorkerUnavailableError } = await import('@lite-wiki/worker-executor')
      signal.throwIfAborted()
      const executor = createWorkerExecutor<ContentCompileRequest, CompileOutcome>(
        resourceStore,
        () => ({
          entry: directory.aliases['@lite-wiki/content-compiler/task'],
          modules: Object.values(directory.providers),
          aliases: directory.aliases
        }),
        signal
      )
      return async (input, requestSignal) => {
        try {
          return await executor.run(input, requestSignal)
        } catch (error) {
          requestSignal.throwIfAborted()
          if (!(error instanceof WorkerUnavailableError)) throw error
          // 环境禁用 Worker 或 Worker 无法启动：这一轮挂载改用同一任务的主线程执行。
          backend = Promise.resolve(local)
          return local(input, requestSignal)
        }
      }
    } catch {
      signal.throwIfAborted()
      return local
    }
  }

  return {
    async compile(request, options) {
      const requestSignal = options?.signal ? AbortSignal.any([signal, options.signal]) : signal
      requestSignal.throwIfAborted()
      const run = await (backend ??= selectBackend())
      requestSignal.throwIfAborted()
      const outcome = await run(
        {
          ...request,
          contentModules: directory.providers,
          runtimeModules: [...directory.runtimeModules],
          runtimeAliases: Object.keys(directory.aliases)
        },
        requestSignal
      )
      requestSignal.throwIfAborted()
      if ('diagnostic' in outcome) throw Object.assign(new Error(outcome.diagnostic.message), outcome.diagnostic)
      return outcome.result
    }
  }
}
