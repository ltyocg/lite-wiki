import type { StoreReader } from '@lite-wiki/core'
import { runtimeCompilerResourceId } from '@lite-wiki/runtime'
import { collectTaskGraph, requireTextResource, type WorkerTaskDirectory } from './graph.ts'
import { createRuntimeModuleWorker } from './module-worker.ts'
import { type TaskRequest, type TaskResponse, workerEntryId } from './protocol.ts'

export type { WorkerTaskDirectory } from './graph.ts'
/** 只有执行环境或传输不可用才抛出此错误；任务自己的错误不应换线程重跑。 */
export class WorkerUnavailableError extends Error {}

/** 同一执行器复用一个 Worker、一份任务实例；任务入口导出 createTask(loader)。 */
export function createWorkerExecutor<Input, Output>(
  store: StoreReader,
  directory: () => WorkerTaskDirectory,
  signal: AbortSignal
) {
  signal.throwIfAborted()
  let running: ReturnType<typeof start> | undefined
  const pending = new Map<number, { resolve(value: Output): void; reject(error: unknown): void }>()
  let sequence = 0
  const stop = (reason: unknown) => {
    running?.controller.abort()
    running = undefined
    for (const request of pending.values()) request.reject(reason)
  }
  function start() {
    const controller = new AbortController()
    try {
      const modules = directory()
      const graph = collectTaskGraph(store, modules)
      const worker = createRuntimeModuleWorker({
        name: modules.entry,
        signal: controller.signal,
        workerSource: requireTextResource(store, workerEntryId),
        bootstrapScripts: [{ source: requireTextResource(store, runtimeCompilerResourceId) }],
        initialization: { entry: modules.entry, records: graph.records, moduleAliases: graph.moduleAliases }
      })
      const options = { signal: controller.signal }
      worker.addEventListener(
        'message',
        ({ data }: MessageEvent<TaskResponse>) => {
          if (data.type === 'unavailable') stop(new WorkerUnavailableError(data.message))
          else if (data.type === 'result') pending.get(data.requestId)?.resolve(data.result as Output)
          else pending.get(data.requestId)?.reject(new Error(data.message))
        },
        options
      )
      worker.addEventListener(
        'error',
        (event) => stop(new WorkerUnavailableError(event.message || 'Worker failed.')),
        options
      )
      worker.addEventListener(
        'messageerror',
        () => stop(new WorkerUnavailableError('Invalid Worker message.')),
        options
      )
      return { graph, worker, controller, modules }
    } catch (error) {
      controller.abort()
      throw new WorkerUnavailableError('Cannot start module Worker.', { cause: error })
    }
  }
  store.subscribe(
    ({ changes, bundleIds }) => {
      if (!running) return
      const { graph, modules } = running
      const invalidate = () => stop(new DOMException('Worker modules changed.', 'AbortError'))
      if (
        changes.some(
          ({ id, previous, next }) =>
            graph.reachable.has(id) &&
            (previous?.content.data !== next?.content.data || previous?.content.mimeType !== next?.content.mimeType)
        )
      )
        return invalidate()
      if (!bundleIds.length) return
      const next = directory()
      if (
        modules.entry !== next.entry ||
        modules.modules.length !== next.modules.length ||
        next.modules.some((id) => !modules.modules.includes(id))
      )
        return invalidate()
      // 普通正文写入不重扫模块代码；别名表换版时才检查它是否影响当前任务。
      if (modules.aliases !== next.aliases && graph.identity !== collectTaskGraph(store, next).identity)
        return invalidate()
      running.modules = next
    },
    { signal }
  )
  signal.addEventListener('abort', () => stop(signal.reason), { once: true })

  return {
    async run(input: Input, requestSignal: AbortSignal): Promise<Output> {
      signal.throwIfAborted()
      requestSignal.throwIfAborted()
      const { worker } = (running ??= start())
      const requestId = ++sequence
      return new Promise<Output>((resolve, reject) => {
        const cleanup = () => {
          pending.delete(requestId)
          requestSignal.removeEventListener('abort', cancel)
        }
        const cancel = () => {
          cleanup()
          reject(requestSignal.reason)
          worker.postMessage({ type: 'cancel', requestId } satisfies TaskRequest)
        }
        pending.set(requestId, {
          resolve(result) {
            cleanup()
            resolve(result)
          },
          reject(error) {
            cleanup()
            reject(error)
          }
        })
        requestSignal.addEventListener('abort', cancel, { once: true })
        try {
          worker.postMessage({ type: 'run', requestId, input } satisfies TaskRequest)
        } catch (error) {
          cleanup()
          reject(error)
        }
      })
    }
  }
}
