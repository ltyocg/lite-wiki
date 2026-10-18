// 插件 CLI 与应用构建共用的构建期中间结果；它只存在于 Build Host，不进入运行时 API。
import type { ResourceFields } from '@lite-wiki/core'
import type { ApplicationPluginDefinition } from '@lite-wiki/core/build'

export type BuildPluginDefinition = ApplicationPluginDefinition & {
  dependencies: Readonly<Record<string, string>>
  sourceDirectory: string
}

export type BuildResourceEntry = {
  fields?: ResourceFields
  createdAt?: string
  path: string
  type: string
  text: string
  updatedAt?: string
}

export type LiteWikiImportAliases = Record<string, string>

export type ModuleEntry = {
  absolutePath: string
  name: string
}
