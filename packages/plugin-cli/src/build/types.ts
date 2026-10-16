// 插件 CLI 与应用构建共用的构建期类型。
import type { ApplicationResourceEntry } from '@lite-wiki/core/application'
import {
  applicationResourcesSchemaVersion,
  applicationStateSchemaVersion,
  modulePackSchemaVersion,
} from '@lite-wiki/core/build'

export type LiteWikiResourceEntry = ApplicationResourceEntry

export type LiteWikiImportAliases = Record<string, string>
export type LiteWikiImportMap = {
  imports?: LiteWikiImportAliases
}

export type LiteWikiApplicationResources = {
  entries: LiteWikiResourceEntry[]
  schemaVersion: typeof applicationResourcesSchemaVersion
}

export type LiteWikiApplicationState = {
  entries: LiteWikiResourceEntry[]
  schemaVersion: typeof applicationStateSchemaVersion
}

export type LiteWikiModulePack = {
  modules: LiteWikiResourceEntry[]
  importMap?: LiteWikiImportMap
  schemaVersion: typeof modulePackSchemaVersion
}

export type ModuleEntry = {
  absolutePath: string
  name: string
}
