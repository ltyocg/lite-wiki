import type { i18n as I18nInstance } from 'i18next'
import { defineCapability } from './plugin-types.ts'
import type { ResourceStore } from './resources/resource-types.ts'

/** 内置 Application Manifest 在只读 system host 中的固定地址。 */
export const applicationManifestPath = 'lw://system/manifest/application.json'

/** 浏览器启动时加载的系统入口脚本地址。 */
export const systemMainPath = 'lw://system/main.js'

/** Resource Store capability；token 同时携带运行时 ID 和返回值类型。 */
export const resourceStoreCapability = defineCapability<ResourceStore>('lite-wiki.resource-store')

/** Localization capability；具体实现由 Platform 提供，Kernel 只依赖 i18next 的公开类型。 */
export const localizationCapability = defineCapability<I18nInstance>('lite-wiki.localization')

/** 应用资源持久化使用的固定存储名称。 */
export const applicationResourcesStoreName = 'application-resources'

/** 应用运行时可变状态使用的固定存储名称。 */
export const applicationStateStoreName = 'application-state'

/** 模块包持久化使用的固定存储名称。 */
export const modulePackStoreName = 'module-pack'

/** 应用资源存储格式版本；格式变化时应显式递增。 */
export const applicationResourcesSchemaVersion = 1

/** 应用运行时状态存储格式版本；格式变化时应显式递增。 */
export const applicationStateSchemaVersion = 1

/** 模块包存储格式版本；格式变化时应显式递增。 */
export const modulePackSchemaVersion = 1
