import {
  defineSharedKey,
  type RuntimeModuleLoader,
  type RuntimeModuleUpdateEvent,
  systemMainPath
} from '@lite-wiki/runtime'
import type { PluginManifest } from '../kernel/plugin-manifest.ts'
import { createCoreUIElement } from './core-ui-element.ts'
import type { ApplicationPluginHost } from './plugin-host.ts'

export type ApplicationState = {
  current?: ApplicationRuntime & { unmount(preserveState?: boolean): Promise<void> }
  hotUpdateController?: AbortController
  starting?: Promise<ApplicationRuntime>
  restarting: boolean
  unsavedUIChoice?: boolean
  uiSession?: { pluginId: string; state: Record<string, unknown>; controller: AbortController }
  errorNode?: HTMLElement
}

export type ApplicationRuntime = {
  host: ApplicationPluginHost
  plugins: readonly PluginManifest[]
  stop(): Promise<void>
}

export const applicationStateKey = defineSharedKey<ApplicationState>('lite-wiki.application-lifecycle')

/** 模块热更新驱动应用重启的状态机：不可接受的热更新先卸载，reload 阶段重新拉起应用入口。 */
export async function handleApplicationUpdate(
  state: ApplicationState,
  loader: RuntimeModuleLoader,
  event: RuntimeModuleUpdateEvent
) {
  if (event.phase === 'before') {
    state.restarting = state.restarting || event.unaccepted.length > 0
    if (state.restarting) {
      await state.current?.unmount(true)
      state.current = undefined
    }
    return
  }
  if (event.phase === 'error') {
    const message = String(event.error)
    state.current?.host.lifecycle.diagnostics.report({
      code: 'runtime-hot-update-failed',
      message,
      details: event.error,
      severity: 'error',
      source: 'lite-wiki.runtime'
    })
    console.error('LiteWiki hot update failed:', event.error)
    state.errorNode?.remove()
    const { element, shadow } = createCoreUIElement(document, 'lw-runtime-error')
    const details = document.createElement('pre')
    details.attributeStyleMap.set('white-space', 'pre-wrap')
    details.setAttribute('role', 'alert')
    details.textContent = `Hot update failed. It will retry after the resources are fixed.\n${message}`
    shadow.append(details)
    document.body.append(element)
    state.errorNode = element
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
    state.errorNode?.remove()
    state.errorNode = undefined
  }
}
