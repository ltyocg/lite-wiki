import type { ResourceRecord } from '@lite-wiki/core'
import type {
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
import { readComponentResourceRecord, readDocumentResourceRecord, readStyleResourceRecord } from './local-store.ts'
import type { OrganizationWorkspaceState, OrganizedDocument, OrganizedDocumentSeed } from './types.ts'

export function createInitialWorkspace(resources: readonly ResourceRecord[]): OrganizationWorkspaceState {
  const workspace = buildResourceWorkspace(resources)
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

function buildResourceWorkspace(resources: readonly ResourceRecord[]): {
  documents: OrganizedDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
} {
  const documentSeeds = resources
    .map((record, index) => readDocumentResourceRecord(record, index))
    .filter((seed): seed is NonNullable<ReturnType<typeof readDocumentResourceRecord>> => seed !== null)
    .map((seed) => normalizeSeedDocument(seed))
  const canonicalPathById = buildDocumentCanonicalPathMap(documentSeeds)

  return {
    documents: documentSeeds.map((seed) => ({
      ...seed,
      canonicalPath: canonicalPathById.get(seed.id) as string,
      kind: 'document' as const,
    })),
    userComponents: resources
      .map(readComponentResourceRecord)
      .filter((seed): seed is NonNullable<ReturnType<typeof readComponentResourceRecord>> => seed !== null)
      .map((seed) => normalizeSeedUserComponent(seed)),
    userStyles: resources
      .map(readStyleResourceRecord)
      .filter((seed): seed is NonNullable<ReturnType<typeof readStyleResourceRecord>> => seed !== null)
      .map((seed) => normalizeSeedUserStyle(seed)),
  }
}

function getInitialOpenEntityPaths(
  documents: OrganizedDocument[],
  userComponents: LiteWikiUserComponentEntity[],
  userStyles: LiteWikiUserStyleEntity[],
  initialActiveEntityPath: string | null,
): string[] {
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
