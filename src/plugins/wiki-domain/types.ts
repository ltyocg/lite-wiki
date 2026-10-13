import type {LiteWikiComponentPath, LiteWikiDocumentPath, LiteWikiLocalStylePath} from '../../plugins/wiki-domain/wiki-paths.ts'

export type LiteWikiDocumentContentType = 'text/markdown' | 'text/mdx'
export type LiteWikiUserComponentContentType = 'text/jsx' | 'text/tsx'
export type LiteWikiUserStyleContentType = 'text/css'
export type LiteWikiEntityContentType =
  | LiteWikiDocumentContentType
  | LiteWikiUserComponentContentType
  | LiteWikiUserStyleContentType
export type LiteWikiEntityPath = LiteWikiDocumentPath | LiteWikiComponentPath | LiteWikiLocalStylePath

type LiteWikiBaseSeed = {
  createdAt: string
  source: string
  system?: boolean
  title: string
  updatedAt: string
}

export type LiteWikiDocumentSeed = LiteWikiBaseSeed & {
  contentType?: string
  id: string
  parentId: string | null
  slug: string
}

export type LiteWikiUserComponentSeed = LiteWikiBaseSeed & {
  contentType?: string
  parent: LiteWikiComponentPath | null
  path: LiteWikiComponentPath
  previewSource?: string
}

export type LiteWikiUserStyleSeed = LiteWikiBaseSeed & {
  contentType?: string
  parent: null
  path: LiteWikiLocalStylePath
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
  canonicalPath: LiteWikiDocumentPath
  parentId: string | null
  slug: string
}

export type LiteWikiUserComponentEntity = LiteWikiBaseEntity & {
  contentType: LiteWikiUserComponentContentType
  kind: 'component'
  parent: LiteWikiComponentPath | null
  path: LiteWikiComponentPath
  previewSource: string
}

export type LiteWikiUserStyleEntity = LiteWikiBaseEntity & {
  contentType: LiteWikiUserStyleContentType
  kind: 'style'
  parent: null
  path: LiteWikiLocalStylePath
}

export type LiteWikiEntity = LiteWikiDocument | LiteWikiUserComponentEntity | LiteWikiUserStyleEntity

export type EditorState = {
  contentType: LiteWikiEntityContentType
  id: string
  kind: LiteWikiEntity['kind']
  mode: 'new' | 'edit'
  originalPath: LiteWikiEntityPath | null
  parent: string | LiteWikiComponentPath | null
  path: LiteWikiEntityPath
  previewSource: string
  source: string
  title: string
}

export type InitialWorkspaceState = {
  activeEntityPath: LiteWikiEntityPath | null
  documents: LiteWikiDocument[]
  openEntityPaths: LiteWikiEntityPath[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}

export type WorkspaceSeeds = {
  components?: LiteWikiUserComponentSeed[]
  documents: LiteWikiDocumentSeed[]
  styles?: LiteWikiUserStyleSeed[]
}

export type WorkspaceAppProps = {
  seeds: WorkspaceSeeds
}
