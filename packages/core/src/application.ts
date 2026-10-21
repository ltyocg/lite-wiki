import { defineCapability, type PluginHostAccess } from './plugin-host.ts'
import type { ResourceStore } from './resource-store.ts'
import type { ResourceRecord } from './resources.ts'

/** 单一 HTML Resource Bundle 数据包；records 可以包含同一 id 的 bundled 和 document 记录。 */
export interface ResourceBundle {
  records: readonly ResourceRecord[]
}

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

/** 浏览器启动时加载的系统入口资源身份。 */
export const systemMainPath = '$:/core/main.js'

/** Resource Store capability；token 同时携带运行时 ID 和返回值类型。 */
export const resourceStoreCapability = defineCapability<ResourceStore>('lite-wiki.resource-store')

/** 单一 HTML Resource Bundle 数据包的固定名称。 */
export const resourceBundleStoreName = 'resource-bundle'

/** 导出当前应用 HTML 时使用的文档标题。 */
export interface ApplicationHtmlExportOptions {
  /** 生成 HTML 文档的标题。 */
  title?: string
}

/** 将应用资源导出为可恢复 HTML 的服务。 */
export interface ApplicationResourceExporter {
  saveHtml(options: ApplicationHtmlExportOptions): void
}

/** 导出应用资源的通用能力。 */
export const applicationResourceExporterCapability = defineCapability<ApplicationResourceExporter>(
  'lite-wiki.application-resource-exporter',
)
