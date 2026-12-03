import type { RuntimeCompiler, RuntimeModuleLoader } from '@lite-wiki/runtime'
import type { i18n } from 'i18next'
import type { PluginHostAccess } from '../plugins/host.ts'
import type { ResourceStore } from '../resources.ts'

export interface ApplicationShellContext {
  host: PluginHostAccess
  application: ApplicationHost
  /** 当前挂载的生命期；热更新重挂载也会中止。 */
  signal: AbortSignal
  /** 与 state 共同跨同一 Shell 的重挂载保留；切换 Shell 或停止应用时中止。 */
  lifetimeSignal: AbortSignal
  state: Record<string, unknown>
}

/** Core 应用宿主实际消费的 Shell 扩展。 */
export interface IApplicationShell {
  mount(context: ApplicationShellContext): void | Promise<void>
}

/** 固定的 Core 公开能力，不是插件自定义服务容器。 */
export interface ApplicationHost {
  readonly document: Document
  readonly resourceStore: ResourceStore
  readonly moduleLoader: RuntimeModuleLoader
  readonly compiler: RuntimeCompiler
  readonly localization: i18n

  saveHtml(options?: { title?: string }): void

  onReady(listener: () => void, options?: { signal?: AbortSignal }): void
}
