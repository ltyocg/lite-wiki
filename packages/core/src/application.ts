import type { PluginHostAccess } from './plugins.ts'

/** Shell 挂载时收到的最小宿主上下文。 */
export interface ApplicationShellContext {
  /** Shell 自行解释的挂载容器，例如 DOM 元素。 */
  container: unknown
  /** 当前应用的插件宿主。 */
  host: PluginHostAccess
}

/** 可作为 Shell 贡献注册到宿主的挂载实现。 */
export interface ApplicationShellContribution {
  /** 将 Shell 挂载到应用容器。 */
  mount(context: ApplicationShellContext): void | Promise<void>
}
