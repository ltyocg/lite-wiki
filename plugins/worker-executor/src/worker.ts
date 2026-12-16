import { ModuleReadiness } from './module-worker.ts'
import type { TaskRequest, TaskResponse } from './protocol.ts'

const port = globalThis as unknown as {
  addEventListener(type: 'message', listener: (event: MessageEvent<TaskRequest>) => void): void
  postMessage(message: TaskResponse): void
}
const readiness = new ModuleReadiness()
const active = new Map<number, AbortController>()
let run: (input: unknown, signal: AbortSignal) => unknown

port.addEventListener('message', ({ data }) => {
  if (data.type === 'initialize') {
    readiness.startInitialization(data, async (loader) => {
      const { createTask } = await loader.import(data.entry)
      if (typeof createTask !== 'function') throw new Error(`Missing task factory: ${data.entry}`)
      run = createTask(loader)
      if (typeof run !== 'function') throw new Error(`Invalid task factory: ${data.entry}`)
    })
  } else if (data.type === 'cancel') active.get(data.requestId)?.abort()
  else void dispatch(data)
})

async function dispatch({ input, requestId }: Extract<TaskRequest, { type: 'run' }>) {
  const controller = new AbortController()
  active.set(requestId, controller)
  let initialized = false
  try {
    await readiness.requireInitialized()
    initialized = true
    controller.signal.throwIfAborted()
    const result = await run(input, controller.signal)
    if (!controller.signal.aborted) port.postMessage({ type: 'result', requestId, result })
  } catch (error) {
    if (!controller.signal.aborted)
      port.postMessage({
        type: initialized ? 'failed' : 'unavailable',
        requestId,
        message: error instanceof Error ? error.message : String(error)
      })
  } finally {
    active.delete(requestId)
  }
}
