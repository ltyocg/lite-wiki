import type {
  LiteWikiEntityPath,
  LiteWikiUserComponentEntity,
  LiteWikiUserComponentSeed,
  LiteWikiUserStyleEntity,
  LiteWikiUserStyleSeed,
} from '@lite-wiki/wiki-domain/types.ts'
import {
  normalizeComponentContentType,
  normalizeDocumentContentType,
  normalizeStyleContentType,
} from '@lite-wiki/wiki-domain/wiki-content.ts'
import {
  getComponentRelativePath,
  parseComponentReference,
  parseLocalStyleFilePath,
} from '@lite-wiki/wiki-domain/wiki-paths.ts'
import type { TFunction } from 'i18next'
import { buildDocumentCanonicalPathMap } from './document-model.ts'
import { createDocumentSlug, normalizeDocumentTitle } from './document-paths.ts'
import type {
  OrganizationWorkspaceSeeds,
  OrganizationWorkspaceState,
  OrganizedDocument,
  OrganizedDocumentSeed,
} from './types.ts'

const legacyRuntimeIndexDocumentTitle = '运行时索引'

export function createInitialWorkspace(seeds: OrganizationWorkspaceSeeds): OrganizationWorkspaceState {
  const workspace = buildSeedWorkspace(seeds)
  const initialActiveEntityPath =
    workspace.documents[0]?.canonicalPath ?? workspace.userComponents[0]?.path ?? workspace.userStyles[0]?.path ?? null
  const openEntityPaths = getInitialOpenEntityPaths(
    workspace.documents,
    workspace.userComponents,
    workspace.userStyles,
    initialActiveEntityPath,
  )

  return {
    activeEntityPath: initialActiveEntityPath,
    documents: workspace.documents,
    openEntityPaths,
    userComponents: workspace.userComponents,
    userStyles: workspace.userStyles,
  }
}

export function suggestUntitledTitle(t: TFunction): string {
  return t('@lite-wiki/wiki-domain:newEntryTitleBase')
}

export function suggestUntitledComponentTitle(): string {
  return 'UserComponent'
}

function buildSeedWorkspace(seeds: OrganizationWorkspaceSeeds): {
  documents: OrganizedDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
} {
  const documentSeeds = seeds.documents
    .map((seed) => normalizeSeedDocument(seed))
    .filter((document) => !isLegacyRuntimeIndexDocument(document))
  const canonicalPathById = buildDocumentCanonicalPathMap(documentSeeds)

  return {
    documents: documentSeeds.map((seed) => ({
      ...seed,
      canonicalPath: canonicalPathById.get(seed.id) as string,
      kind: 'document' as const,
    })),
    userComponents: (seeds.components ?? []).map((seed) => normalizeSeedUserComponent(seed)),
    userStyles: (seeds.styles ?? []).map((seed) => normalizeSeedUserStyle(seed)),
  }
}

function getInitialOpenEntityPaths(
  documents: OrganizedDocument[],
  userComponents: LiteWikiUserComponentEntity[],
  userStyles: LiteWikiUserStyleEntity[],
  initialActiveEntityPath: LiteWikiEntityPath | null,
): LiteWikiEntityPath[] {
  const recentEntityPaths = [...documents, ...userComponents, ...userStyles]
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
    .slice(0, 2)
    .map((entity) => (entity.kind === 'document' ? entity.canonicalPath : entity.path))

  if (!initialActiveEntityPath) {
    return recentEntityPaths
  }

  return [initialActiveEntityPath, ...recentEntityPaths.filter((path) => path !== initialActiveEntityPath)].slice(0, 2)
}

function normalizeSeedDocument(seed: OrganizedDocumentSeed) {
  return {
    ...seed,
    contentType: normalizeDocumentContentType(seed.contentType),
    slug: createDocumentSlug(seed.slug),
    title: normalizeDocumentTitle(seed.title),
  }
}

function normalizeSeedUserComponent(seed: LiteWikiUserComponentSeed): LiteWikiUserComponentEntity {
  return {
    ...seed,
    contentType: normalizeComponentContentType(seed.contentType),
    id: parseComponentReference(seed.path)?.relativePath ?? getComponentRelativePath(seed.path),
    kind: 'component',
    previewSource: typeof seed.previewSource === 'string' ? seed.previewSource : '',
  }
}

function normalizeSeedUserStyle(seed: LiteWikiUserStyleSeed): LiteWikiUserStyleEntity {
  return {
    ...seed,
    contentType: normalizeStyleContentType(seed.contentType),
    id: parseLocalStyleFilePath(seed.path)?.relativePath ?? seed.path,
    kind: 'style',
  }
}

function isLegacyRuntimeIndexDocument(document: OrganizedDocumentSeed): boolean {
  return document.system === true && document.title === legacyRuntimeIndexDocumentTitle
}
