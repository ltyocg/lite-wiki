import type { RuntimeModuleWorkerInitializeMessage } from './module-worker.ts'

export const workerEntryId = '$:/plugins/@lite-wiki/worker-executor/worker.js'

export type TaskRequest =
  | RuntimeModuleWorkerInitializeMessage
  | { type: 'run'; requestId: number; input: unknown }
  | { type: 'cancel'; requestId: number }
export type TaskResponse =
  | { type: 'result'; requestId: number; result: unknown }
  | { type: 'failed' | 'unavailable'; requestId: number; message: string }
