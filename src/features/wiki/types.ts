import type {LiteWikiComponent as RuntimeComponent} from '#lite-wiki/runtime'
import type {LiteWikiComponentPath, LiteWikiDocumentPath} from './lib/wiki-paths.ts'

export type LiteWikiDocumentContentType = 'text/markdown' | 'text/mdx'
export type LiteWikiUserComponentContentType = 'text/jsx' | 'text/tsx'
export type LiteWikiEntityContentType = LiteWikiDocumentContentType | LiteWikiUserComponentContentType
export type LiteWikiEntityPath = LiteWikiDocumentPath | LiteWikiComponentPath

export type SiteConfig = {
  title: string
  storageKey: string
}

type LiteWikiBaseSeed = {
  createdAt: string
  id: string
  source: string
  system?: boolean
  title: string
  updatedAt: string
}

export type LiteWikiDocumentSeed = LiteWikiBaseSeed & {
  contentType?: string
  parent: LiteWikiDocumentPath | null
}

export type LiteWikiUserComponentSeed = LiteWikiBaseSeed & {
  contentType?: string
  parent: LiteWikiComponentPath | null
}

type LiteWikiBaseEntity = {
  createdAt: string
  id: string
  source: string
  system?: boolean
  title: string
  updatedAt: string
}

export type LiteWikiDocument = LiteWikiBaseEntity & {
  contentType: LiteWikiDocumentContentType
  kind: 'document'
  parent: LiteWikiDocumentPath | null
  path: LiteWikiDocumentPath
}

export type LiteWikiUserComponentEntity = LiteWikiBaseEntity & {
  contentType: LiteWikiUserComponentContentType
  kind: 'component'
  parent: LiteWikiComponentPath | null
  path: LiteWikiComponentPath
}

export type LiteWikiEntity = LiteWikiDocument | LiteWikiUserComponentEntity

export type EditorState = {
  contentType: LiteWikiEntityContentType
  id: string
  kind: LiteWikiEntity['kind']
  mode: 'new' | 'edit'
  originalPath: LiteWikiEntityPath | null
  parent: LiteWikiDocumentPath | LiteWikiComponentPath | null
  path: LiteWikiEntityPath
  source: string
  title: string
}

export type InitialWorkspaceState = {
  activeEntityPath: LiteWikiEntityPath | null
  documents: LiteWikiDocument[]
  openEntityPaths: LiteWikiEntityPath[]
  userComponents: LiteWikiUserComponentEntity[]
}

export type WorkspaceSeeds = {
  components?: LiteWikiUserComponentSeed[]
  documents: LiteWikiDocumentSeed[]
}

export type WorkspaceAppProps = {
  components: RuntimeComponent[]
  seeds: WorkspaceSeeds
  site: SiteConfig
}
