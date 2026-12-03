import {
  createComponentResourceId,
  type LiteWikiDocument,
  type LiteWikiUserComponentEntity,
  type LiteWikiUserStyleEntity,
  type WikiContent
} from '@lite-wiki/wiki-domain/helpers'

const timestamps = { createdAt: '', updatedAt: '' }

export function fixtureDocument(
  id: string,
  canonicalPath: string,
  source: string,
  contentType: LiteWikiDocument['contentType'] = 'text/mdx'
): LiteWikiDocument {
  const title = canonicalPath.split('/').at(-1)!
  return { id, canonicalPath, title, slug: title, source, contentType, parentId: null, kind: 'document', ...timestamps }
}

export function fixtureComponent(path: string, source: string): LiteWikiUserComponentEntity {
  return {
    id: createComponentResourceId(path),
    kind: 'component',
    path,
    title: path,
    source,
    previewSource: '',
    contentType: 'text/tsx',
    ...timestamps
  }
}

export function fixtureStyle(path: string, source: string): LiteWikiUserStyleEntity {
  return {
    id: createComponentResourceId(path),
    kind: 'style',
    path,
    title: path,
    source,
    contentType: 'text/css',
    ...timestamps
  }
}

export function fixtureWiki(overrides: Partial<WikiContent> = {}): WikiContent {
  return { documents: [], userComponents: [], userStyles: [], userDirectories: [], ...overrides }
}
