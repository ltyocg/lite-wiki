import type { PreviewCompileRequest, PreviewCompileResult, PreviewDiagnostic } from './compiler.ts'
import type { RuntimeModuleWorkerInitializeMessage } from './module-worker.ts'

export const workerEntryId = '$:/plugins/@lite-wiki/preview/worker.js'
export const compilerId = '$:/plugins/@lite-wiki/preview/compiler.js'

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
