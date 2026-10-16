import type { ApplicationResourceEntry } from '../kernel/application-types.ts'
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

/** 导出应用资源时需要写入的内容和文档标题。 */
export interface ApplicationHtmlExportOptions {
  /** 需要写入 application-resources 的资源。 */
  entries: readonly ApplicationResourceEntry[]
  /** 需要从原始 application-resources 中移除并由 entries 替换的路径。 */
  replacePaths: readonly string[]
  /** 生成 HTML 文档的标题。 */
  title: string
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
