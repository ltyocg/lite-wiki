import type { i18n as I18nInstance } from 'i18next'
import { defineCapability } from './plugin-types.ts'
import type { ResourceStore } from './resources/index.ts'

/** 内置 Application Manifest 的框架资源身份；阶段三前仍由构建映射生成。 */
export const applicationManifestPath = '$:/manifest/application.json'

/** 浏览器启动时加载的系统入口资源身份；阶段三前仍由构建映射生成。 */
export const systemMainPath = '$:/core/main.js'

/** Resource Store capability；token 同时携带运行时 ID 和返回值类型。 */
export const resourceStoreCapability = defineCapability<ResourceStore>('lite-wiki.resource-store')

/** Localization capability；具体实现由 Platform 提供，Kernel 只依赖 i18next 的公开类型。 */
export const localizationCapability = defineCapability<I18nInstance>('lite-wiki.localization')

/** 单一 HTML Resource Seed 数据包的固定名称。 */
export const resourceSeedStoreName = 'resource-seed'

/** 单一 HTML Resource Seed 数据包格式版本。 */
export const resourceSeedSchemaVersion = 2
