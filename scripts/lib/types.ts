export type LiteWikiComponent = {
  createdAt?: string
  path: string
  previewSource?: string
  title?: string
  type: string
  text: string
  updatedAt?: string
}

export type LiteWikiImportAliases = Record<string, string>
export type LiteWikiImportMap = {
  imports?: LiteWikiImportAliases
}

export type LiteWikiDependencyStore = {
  modules: LiteWikiComponent[]
  importMap?: LiteWikiImportMap
}

export type ModuleEntry = {
  absolutePath: string
  name: string
}
