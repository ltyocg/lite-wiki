import type { RuntimeCompiler, RuntimeModuleLoader } from '@lite-wiki/runtime'
import type { i18n } from 'i18next'
import type { PluginHostAccess, PluginWorker } from './plugins.ts'
import type { ResourceStore } from './resources.ts'

export interface ApplicationShellContext {
  host: PluginHostAccess
  application: ApplicationHost
  signal: AbortSignal
  state: Record<string, unknown>
  lifecycle: { reason: 'update' | 'dispose'; onDispose(cleanup: () => void): void }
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

  worker(pluginId: string, name: string): PluginWorker

  onReady(listener: () => void, options?: { signal?: AbortSignal }): () => void
}
