// 插件 CLI 与应用构建共用的构建期类型。
import type { ApplicationResourceEntry } from '@lite-wiki/core/application'

export type LiteWikiResourceEntry = ApplicationResourceEntry

export type LiteWikiImportAliases = Record<string, string>

export type ModuleEntry = {
  absolutePath: string
  name: string
}
