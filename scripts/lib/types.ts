export type LiteWikiComponent = {
  path: string
  type: string
  text: string
}

export type LiteWikiFile = {
  createdAt?: string
  path: string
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

export type LiteWikiLocalStore = {
  files: LiteWikiFile[]
}
