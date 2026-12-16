import type { RuntimeCompiler, RuntimeModuleLoader } from '@lite-wiki/runtime'
import type { i18n } from 'i18next'
import type { PluginHostAccess } from '../plugins/host.ts'
import type { ResourceStore } from '../resources.ts'

export interface ApplicationUIContext {
  host: PluginHostAccess
  application: ApplicationHost
  /** 当前挂载的生命期；热更新重挂载也会中止。 */
  signal: AbortSignal
  /** 与 state 共同跨同一主界面的重挂载保留；切换主界面或停止应用时中止。 */
  lifetimeSignal: AbortSignal
  state: Record<string, unknown>
}

/** Core 应用宿主实际消费的主界面扩展。 */
export interface IApplicationUI {
  /** Core 仅在本轮挂载信号未中止时调用；异步挂载仍需响应中止。 */
  mount(context: ApplicationUIContext): void | Promise<void>
}

/** 只声明主界面，由 Core 在启动时调用 mount。 */
export function defineApplicationUI(ui: IApplicationUI): IApplicationUI {
  return Object.freeze({ ...ui })
}

/** 固定的 Core 公开能力，不是插件自定义服务容器。 */
export interface ApplicationHost {
  readonly document: Document
  readonly resourceStore: ResourceStore
  readonly moduleLoader: RuntimeModuleLoader
  readonly compiler: RuntimeCompiler
  readonly localization: i18n

  /** 导出完成后才返回；导出或快照改写失败时返回的 Promise 被拒绝。 */
  saveHtml(options?: { title?: string }): Promise<void>

  onReady(listener: () => void, options?: { signal?: AbortSignal }): void
}
