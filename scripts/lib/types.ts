export type LiteWikiComponent = {
  path: string
  type: string
  text: string
}

export type LiteWikiImportAliases = Record<string, string>
export type LiteWikiImportScopes = Record<string, LiteWikiImportAliases>
export type LiteWikiImportMap = {
  imports: LiteWikiImportAliases
  scopes?: LiteWikiImportScopes
}

export type ModuleEntry = {
  absolutePath: string
  name: string
}

export type DiscoveredPlugin = {
  id: string
  dir: string
  vendors?: string[]
}
