import {
  defineSharedKey,
  type RuntimeModuleLoader,
  type RuntimeModuleUpdateEvent,
  systemMainPath
} from '@lite-wiki/runtime'
import type { ApplicationRuntime } from './main.ts'

export type ApplicationState = {
  current?: ApplicationRuntime & { unmount(preserveState?: boolean): Promise<void> }
  controller?: AbortController
  starting?: Promise<ApplicationRuntime>
  restarting: boolean
  shellStates: Map<string, Record<string, unknown>>
  shellDisposers: Map<string, () => void>
  errorNode?: HTMLElement
}

export const applicationStateKey = defineSharedKey<ApplicationState>('lite-wiki.application-lifecycle')
export const applicationCompositionResourceId = '$:/core/application.json'

/** 模块热更新驱动应用重启的状态机：不可接受的热更新先卸载，reload/after 阶段重新拉起应用入口。 */
export async function handleApplicationUpdate(
  state: ApplicationState,
  loader: RuntimeModuleLoader,
  event: RuntimeModuleUpdateEvent
): Promise<void> {
  if (event.phase === 'before') {
    state.restarting =
      state.restarting || event.unaccepted.length > 0 || event.changed.includes(applicationCompositionResourceId)
    if (state.restarting) {
      await state.current?.unmount(true)
      state.current = undefined
    }
    return
  }
  if (event.phase === 'error') {
    state.current?.host.diagnostics.report({
      code: 'runtime-hot-update-failed',
      message: String(event.error),
      details: event.error,
      severity: 'error',
      source: 'lite-wiki.runtime'
    })
    console.error('LiteWiki hot update failed:', event.error)
    state.errorNode?.remove()
    const node = document.createElement('pre')
    node.dataset.liteWiki = 'runtime-error'
    node.textContent = `Hot update failed. It will retry after the resources are fixed.\n${String(event.error)}`
    document.body.append(node)
    state.errorNode = node
    return
  }
  if (event.phase === 'reload') {
    if (!state.restarting) return
    const module = await loader.import(systemMainPath)
    if (typeof module.default !== 'function')
      throw new Error('Core entry must default-export an application startup function.')
    await module.default()
    return
  }
  if (event.phase === 'after') {
    if (state.restarting) {
      const entry = await loader.import(systemMainPath)
      await (entry.default as () => Promise<ApplicationRuntime>)()
    }
    state.errorNode?.remove()
  }
}
