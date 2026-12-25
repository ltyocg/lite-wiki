import type { RuntimeResourceCatalog } from '@lite-wiki/runtime'
import type { PluginActivationScope } from '../kernel/plugin-lifecycle.ts'
import type { PluginManifest } from '../kernel/plugin-manifest.ts'
import type { ResourceStore } from '../kernel/resources.ts'
import type { Localization } from '../localization.ts'

export interface ApplicationUIContext {
  application: ApplicationHost
  /** 当前挂载的生命期；热更新重挂载也会中止。 */
  signal: AbortSignal
  /** 与 state 共同跨同一主界面的重挂载保留；切换主界面或停止应用时中止。 */
  sessionSignal: AbortSignal
  state: Record<string, unknown>
}

/** Core 应用宿主实际消费的主界面扩展。 */
export interface IApplicationUI {
  /** Core 仅在本轮挂载信号未中止时调用；异步挂载仍需响应中止。 */
  mount(context: ApplicationUIContext): void | Promise<void>
}

/** 只声明主界面，由 Core 在启动时调用 mount。 */
export function defineApplicationUI(ui: IApplicationUI) {
  return Object.freeze({ ...ui })
}

/** 固定的 Core 公开能力，不是插件自定义服务容器。 */
export interface ApplicationHost {
  readonly document: Document
  readonly resourceStore: ResourceStore
  readonly moduleLoader: ApplicationModuleLoader
  readonly localization: Localization

  /** 本轮选定的启用组合。可选依赖未启用时不要导入，即便资源仍然可寻址。 */
  listEnabledPlugins(): readonly PluginManifest[]

  /** 启动 HTML 下载后完成；导出失败时拒绝。 */
  saveHtml(options?: { title?: string }): Promise<void>

  /** 主界面挂载并同步后通知一次，已就绪时立即调用。不等待返回的 Promise；监听器错误只记录诊断。 */
  onReady(listener: () => void, options?: { signal?: AbortSignal }): void
}

/** 宿主只能创建独立作用域；不能从插件关闭、更新或订阅根 Loader。 */
export interface ApplicationModuleLoader {
  createScope(catalog: RuntimeResourceCatalog): ApplicationModuleScope
}

export interface ApplicationModuleScope {
  import(specifier: string): Promise<Record<string, unknown>>
  close(): Promise<void>
}

export interface PluginActivationContext extends PluginActivationScope {
  readonly application: ApplicationHost
}

export interface PluginLifecycleHooks {
  activate(context: PluginActivationContext): void | Promise<void>
}

/** 声明由 Core 调用的插件激活入口。 */
export function definePluginLifecycle<T extends PluginLifecycleHooks>(
  hooks: T & Record<Exclude<keyof T, keyof PluginLifecycleHooks>, never>
): Readonly<T> {
  return Object.freeze({ ...hooks })
}

export function assertPluginLifecycle(value: unknown, pluginId: string): asserts value is PluginLifecycleHooks {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Plugin lifecycle entry must default-export a descriptor: ' + pluginId)
  for (const field of Object.keys(value)) {
    if (field !== 'activate') throw new Error('Unsupported plugin lifecycle field: ' + field)
  }
  if (!Object.hasOwn(value, 'activate') || typeof (value as PluginLifecycleHooks).activate !== 'function')
    throw new Error(`Invalid plugin activate hook: ${pluginId}. Expected activate(context).`)
}
