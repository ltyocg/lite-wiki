export type LiteWikiComponent = {
  path: string
  type: string
  text: string
}

export type LiteWikiDependencyStore = {
  modules: LiteWikiComponent[]
}

export type ModuleEntry = {
  absolutePath: string
  name: string
}
