declare global {
  type LiteWikiComponent = {
    path: string
    type: string
    text: string
  }

  type LiteWikiRuntime = {
    listComponents(): LiteWikiComponent[]
    getComponent(path: string): LiteWikiComponent | null
    getText(path: string): string | null
    getJson(path: string): unknown
  }

  interface Window {
    LiteWiki: LiteWikiRuntime
  }
}

export {}
