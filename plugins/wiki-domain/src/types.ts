import type { LiteWikiComponentPath, LiteWikiDocumentPath, LiteWikiLocalStylePath } from './wiki-paths.ts'

export type { LiteWikiComponentPath, LiteWikiDocumentPath, LiteWikiLocalStylePath } from './wiki-paths.ts'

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
