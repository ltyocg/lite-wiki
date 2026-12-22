import type { RuntimeResourceCatalog } from '@lite-wiki/runtime'
import type { PluginActivationScope } from '../kernel/plugin-lifecycle.ts'
import type { PluginManifest } from '../kernel/plugin-manifest.ts'
import type { ResourceStore, StoreItem, StoreReader } from '../kernel/resources.ts'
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
export function defineApplicationUI(ui: IApplicationUI): IApplicationUI {
  return Object.freeze({ ...ui })
}

/** 启动准备先于激活，仅提供资源读取、文档、本地化和模块子作用域。 */
export interface ApplicationPreparationHost {
  readonly document: Document
  readonly resourceStore: StoreReader
  readonly moduleLoader: ApplicationModuleLoader
  readonly localization: Localization
}

/** 固定的 Core 公开能力，不是插件自定义服务容器。 */
export interface ApplicationHost extends ApplicationPreparationHost {
  readonly resourceStore: ResourceStore

  /** 本轮选定的启用组合。可选依赖未启用时不要导入，即便资源仍然可寻址。 */
  listEnabledPlugins(): readonly PluginManifest[]

  /** 导出完成后才返回；导出或快照改写失败时返回的 Promise 被拒绝。 */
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

/** 启动准备的输入；此时还未选择主界面，也没有插件被激活。 */
export interface PluginPreparationContext {
  readonly pluginId: string
  readonly signal: AbortSignal
  readonly application: ApplicationPreparationHost
}

export interface PluginActivationContext extends PluginActivationScope {
  readonly application: ApplicationHost
  /** prepare 的返回值；插件没有声明准备入口时为 undefined。 */
  readonly prepareResult: unknown

  /** 登记保存 HTML 前的快照改写。多个插件按激活顺序依次改写，停用时移除。 */
  registerSavedHtmlTransform(transform: SavedHtmlTransform): void
}

/** 保存 HTML 前改写物理快照；返回值只写入导出的 HTML，不写回 Store。 */
export type SavedHtmlTransform = (items: readonly StoreItem[]) => readonly StoreItem[] | Promise<readonly StoreItem[]>

export interface PluginLifecycleHooks {
  /** 完成启动前置条件；返回值只交给同一轮同一插件的 activate。 */
  prepare?(context: PluginPreparationContext): unknown | Promise<unknown>
  activate?(context: PluginActivationContext): void | Promise<void>
}

type NonEmptyLifecycleHooks = PluginLifecycleHooks &
  (Required<Pick<PluginLifecycleHooks, 'prepare'>> | Required<Pick<PluginLifecycleHooks, 'activate'>>)

/** 声明由 Core 在各自阶段调用的生命周期钩子。 */
export function definePluginLifecycle<T extends PluginLifecycleHooks>(
  hooks: T & NonEmptyLifecycleHooks & Record<Exclude<keyof T, keyof PluginLifecycleHooks>, never>
): Readonly<T> {
  return Object.freeze({ ...hooks })
}

export function assertPluginLifecycleHook<K extends keyof PluginLifecycleHooks>(
  value: unknown,
  hook: K,
  pluginId: string
): asserts value is PluginLifecycleHooks & Required<Pick<PluginLifecycleHooks, K>> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Plugin lifecycle entry must default-export a descriptor: ' + pluginId)
  for (const field of Object.keys(value)) {
    if (field !== 'prepare' && field !== 'activate') throw new Error('Unsupported plugin lifecycle field: ' + field)
  }
  if (!Object.hasOwn(value, hook) || typeof (value as PluginLifecycleHooks)[hook] !== 'function')
    throw new Error(`Invalid plugin ${hook} hook: ${pluginId}. Expected ${hook}(context).`)
}
