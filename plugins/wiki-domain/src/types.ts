import type { ResourceId } from '@lite-wiki/core'

export type LiteWikiDocumentContentType = 'text/markdown' | 'text/mdx'
export type LiteWikiUserComponentContentType = 'text/jsx' | 'text/tsx'
export type LiteWikiUserStyleContentType = 'text/css'
export type LiteWikiEntityContentType =
  | LiteWikiDocumentContentType
  | LiteWikiUserComponentContentType
  | LiteWikiUserStyleContentType
type LiteWikiBaseResourceData = {
  createdAt: string
  source: string
  system?: boolean
  title: string
  updatedAt: string
}

export type LiteWikiUserComponentResourceData = LiteWikiBaseResourceData & {
  contentType?: string
  parent: ResourceId | null
  path: ResourceId
  previewSource?: string
}

export type LiteWikiUserStyleResourceData = LiteWikiBaseResourceData & {
  contentType?: string
  parent: null
  path: ResourceId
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
  parent: ResourceId | null
  path: ResourceId
  previewSource: string
}

export type LiteWikiUserStyleEntity = LiteWikiBaseEntity & {
  contentType: LiteWikiUserStyleContentType
  kind: 'style'
  parent: null
  path: ResourceId
}

export type LiteWikiEntity = LiteWikiDocument | LiteWikiUserComponentEntity | LiteWikiUserStyleEntity
