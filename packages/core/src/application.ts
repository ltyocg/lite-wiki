import type { PluginHostAccess } from './plugins.ts'

/** 插件和 Shell 完成启动、HTML 持久化同步后派发的宿主事件。 */
export const applicationReadyEventName = 'lite-wiki:application-ready'

/** Shell 挂载时收到的最小宿主上下文。 */
export interface ApplicationShellContext {
  /** 当前应用的插件宿主。 */
  host: PluginHostAccess
  /** Shell 的事件、DOM 和异步任务必须跟随该信号释放。 */
  signal: AbortSignal
  /** 同一个 Shell 在页面内重挂载时复用的会话数据。 */
  state: Record<string, unknown>
  /** update 保留可复用的界面根，dispose 释放整个界面。 */
  lifecycle: { reason: 'update' | 'dispose'; onDispose(cleanup: () => void): void }
}

/** 可作为 Shell 贡献注册到宿主的挂载实现。 */
export interface ApplicationShellContribution {
  /** 将 Shell 挂载到应用容器。 */
  mount(context: ApplicationShellContext): void | Promise<void>
}
