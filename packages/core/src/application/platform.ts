import { defineCapability } from '../kernel/plugin-types.ts'

/** 导出当前应用 HTML 时使用的文档标题。 */
export interface ApplicationHtmlExportOptions {
  /** 生成 HTML 文档的标题。 */
  title?: string
}

/** 将应用资源导出为可恢复 HTML 的服务。 */
export interface ApplicationResourceExporter {
  saveHtml(options: ApplicationHtmlExportOptions): void
}

/** 导出应用资源的通用平台能力。 */
export const applicationResourceExporterCapability = defineCapability<ApplicationResourceExporter>(
  'lite-wiki.application-resource-exporter',
)
