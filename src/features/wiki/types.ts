import type {LiteWikiComponent} from '#lite-wiki/runtime'

export type LiteWikiContentType = 'text/html' | 'text/markdown' | 'text/mdx' | 'text/plain'

export type SiteConfig = {
  legacyStorageKeys?: string[]
  title: string
  storageKey: string
}

export type LiteWikiDocumentSeed = {
  contentType?: string
  title: string
  text: string
  createdAt: string
  updatedAt: string
  system?: boolean
}

export type LiteWikiDocument = Omit<LiteWikiDocumentSeed, 'contentType'> & {
  contentType: LiteWikiContentType
}

export type EditorState = {
  contentType: LiteWikiContentType
  mode: 'new' | 'edit'
  originalTitle: string | null
  title: string
  text: string
}

export type StoryTabItem = {
  key: string
  title: string
  subtitle: string
  dirty: boolean
  system: boolean
}

export type WorkspaceViewMode = 'stacked' | 'tabs'

export type InitialWorkspaceState = {
  activeStoryKey: string | null
  documents: LiteWikiDocument[]
  storyTitles: string[]
}

export type WikiAppProps = {
  components: LiteWikiComponent[]
  seeds: LiteWikiDocumentSeed[]
  site: SiteConfig
}
