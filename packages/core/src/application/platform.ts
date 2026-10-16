import { defineCapability } from '../kernel/plugin-types.ts'
import type { ResourceOverlayStore, ResourceSnapshotPersistence } from '../kernel/resources/resource-types.ts'

/** 创建资源覆盖层的通用工厂。 */
export interface ResourceOverlayStoreFactory {
  create(): ResourceOverlayStore
}

/** 创建资源快照持久化适配器的通用工厂。 */
export interface ResourceSnapshotPersistenceFactory {
  create(): ResourceSnapshotPersistence
}

/** 导出当前应用 HTML 时使用的文档标题。 */
export interface ApplicationHtmlExportOptions {
  /** 生成 HTML 文档的标题。 */
  title?: string
}

/** 将应用资源导出为可恢复 HTML 的服务。 */
export interface ApplicationResourceExporter {
  saveHtml(options: ApplicationHtmlExportOptions): void
}

/** 创建资源覆盖层的通用平台能力。 */
export const resourceOverlayStoreFactoryCapability = defineCapability<ResourceOverlayStoreFactory>(
  'lite-wiki.resource-overlay-store-factory',
)

/** 创建资源快照持久化适配器的通用平台能力。 */
export const resourceSnapshotPersistenceFactoryCapability = defineCapability<ResourceSnapshotPersistenceFactory>(
  'lite-wiki.resource-snapshot-persistence-factory',
)

/** 导出应用资源的通用平台能力。 */
export const applicationResourceExporterCapability = defineCapability<ApplicationResourceExporter>(
  'lite-wiki.application-resource-exporter',
)
