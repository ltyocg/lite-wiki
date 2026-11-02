export type LiteWikiDocumentContentType = 'text/markdown' | 'text/mdx'
export type LiteWikiUserComponentContentType = 'text/jsx' | 'text/tsx'
export type LiteWikiUserStyleContentType = 'text/css'
export type LiteWikiEntityContentType =
  | LiteWikiDocumentContentType
  | LiteWikiUserComponentContentType
  | LiteWikiUserStyleContentType

type LiteWikiBaseEntity = {
  createdAt: string
  /** 22 位 base62 随机串，是条目在 ResourceBundle 中的 ResourceId。 */
  id: string
  source: string
  system?: boolean
  title: string
  updatedAt: string
}

export type LiteWikiDocument = LiteWikiBaseEntity & {
  canonicalPath: string
  contentType: LiteWikiDocumentContentType
  kind: 'document'
  parentId: string | null
  slug: string
}

export type LiteWikiUserComponentEntity = LiteWikiBaseEntity & {
  contentType: LiteWikiUserComponentContentType
  kind: 'component'
  /** 组件路径；与 title 一致，层级由路径段派生。 */
  path: string
  previewSource: string
}

export type LiteWikiUserStyleEntity = LiteWikiBaseEntity & {
  contentType: LiteWikiUserStyleContentType
  kind: 'style'
  /** 样式路径；与 title 一致，层级由路径段派生。 */
  path: string
}

export type LiteWikiEntity = LiteWikiDocument | LiteWikiUserComponentEntity | LiteWikiUserStyleEntity
