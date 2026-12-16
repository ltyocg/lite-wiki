import {
  compileContentRequest,
  type ContentCompileRequest,
  type ContentCompileResult,
  type ContentDiagnostic,
  createContentCompilerCache,
  serializeContentDiagnostic
} from './compiler.ts'

export type CompileOutcome = { result: ContentCompileResult } | { diagnostic: ContentDiagnostic }

/** 主线程和 Worker 均调用这一个入口。缓存只属于当前任务实例；每次读取当前请求的快照。 */
export function createTask(loader: { import(id: string): Promise<Record<string, unknown>> }) {
  const cache = createContentCompilerCache()
  return async (request: ContentCompileRequest, signal: AbortSignal): Promise<CompileOutcome> => {
    try {
      const result = await compileContentRequest(request, {
        cache,
        isCancelled: () => signal.aborted,
        loadContentModules: async (id) => (await loader.import(id)).default
      })
      return { result }
    } catch (error) {
      signal.throwIfAborted()
      return { diagnostic: serializeContentDiagnostic(error) }
    }
  }
}
