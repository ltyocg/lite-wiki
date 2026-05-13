export interface LiteWikiComponent {
  path: string
  type: string
  text: string
}

export type LiteWikiRuntime = {
  listComponents(): LiteWikiComponent[]
  getComponent(path: string): LiteWikiComponent | null
  getText(path: string): string | null
}

declare const LiteWiki: LiteWikiRuntime

export default LiteWiki
