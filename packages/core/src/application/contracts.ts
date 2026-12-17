import type { RuntimeResourceCatalog } from '@lite-wiki/runtime'
import type { PluginManifest } from '../kernel/plugin-manifest.ts'
import type { ResourceStore, StoreItem, StoreReader } from '../kernel/resources.ts'
import type { Localization } from '../localization.ts'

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

/** 门禁先于激活，仅提供资源读取、文档、本地化和模块子作用域。 */
export interface PluginGateHost {
  readonly document: Document
  readonly resourceStore: StoreReader
  readonly moduleLoader: ApplicationModuleLoader
  readonly localization: Localization
}

/** 固定的 Core 公开能力，不是插件自定义服务容器。 */
export interface ApplicationHost extends PluginGateHost {
  readonly resourceStore: ResourceStore

  /** 导出完成后才返回；导出或快照改写失败时返回的 Promise 被拒绝。 */
  saveHtml(options?: { title?: string }): Promise<void>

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

export interface PluginHostAccess {
  /** 本轮启用的插件。可选依赖未启用时，不应导入，即便对应模块仍安装在 Store 中。 */
  listPlugins(): readonly PluginManifest[]
}

/** 启动门禁的输入；可以读取宿主，但此时其他插件尚未激活。 */
export interface PluginGateContext {
  readonly pluginId: string
  readonly signal: AbortSignal
  readonly application: PluginGateHost
}

/** 启动门禁：在选择主界面和激活插件之前执行；返回值在本次启动中交给同一插件的 activate。 */
export type PluginGate = (context: PluginGateContext) => unknown | Promise<unknown>

/** 只声明启动门禁，由 Core 在应用启动时调用。 */
export function definePluginGate(gate: PluginGate): PluginGate {
  if (typeof gate !== 'function') throw new Error('Plugin gate must be a function.')
  return Object.freeze(gate)
}

export interface PluginContext {
  readonly pluginId: string
  readonly signal: AbortSignal
  readonly application: ApplicationHost
  readonly host: PluginHostAccess
  /** 启动门禁的返回值；插件没有声明门禁时为 undefined。 */
  readonly gateResult: unknown

  /** 创建资源后立即登记；停止时先中止信号，再逆序等待清理完成。 */
  onDispose(cleanup: () => void | Promise<void>): void

  /** 本次激活期间保存 HTML 前改写物理快照；多个插件按激活顺序依次改写，停止时移除。 */
  transformSavedHtml(transform: SavedHtmlTransform): void
}

/** 保存 HTML 前改写物理快照；返回值只写入导出的 HTML，不写回 Store。 */
export type SavedHtmlTransform = (items: readonly StoreItem[]) => readonly StoreItem[] | Promise<readonly StoreItem[]>

export interface PluginModule {
  activate?(context: PluginContext): void | Promise<void>
}

export function definePlugin(module: PluginModule): PluginModule {
  return Object.freeze({ ...module })
}
