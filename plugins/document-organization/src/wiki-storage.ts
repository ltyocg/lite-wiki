import type { ResourceRecord } from '@lite-wiki/core'
import type {
  LiteWikiUserComponentEntity,
  LiteWikiUserComponentResourceData,
  LiteWikiUserStyleEntity,
  LiteWikiUserStyleResourceData,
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
import type { OrganizedDocument } from './document-model.ts'
import { buildDocumentCanonicalPathMap } from './document-model.ts'
import { createDocumentSlug, normalizeDocumentTitle } from './document-paths.ts'
import { readComponentResourceRecord, readDocumentResourceRecord, readStyleResourceRecord } from './local-store.ts'

type OrganizationWorkspaceState = {
  activeEntityPath: string | null
  documents: OrganizedDocument[]
  openEntityPaths: string[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}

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
  const documentResources = resources
    .map((record, index) => readDocumentResourceRecord(record, index))
    .filter((resource): resource is NonNullable<ReturnType<typeof readDocumentResourceRecord>> => resource !== null)
    .map((resource) => normalizeDocumentResource(resource))
  const canonicalPathById = buildDocumentCanonicalPathMap(documentResources)

  return {
    documents: documentResources.map((resource) => ({
      ...resource,
      canonicalPath: canonicalPathById.get(resource.id) as string,
      kind: 'document' as const,
    })),
    userComponents: resources
      .map(readComponentResourceRecord)
      .filter((resource): resource is NonNullable<ReturnType<typeof readComponentResourceRecord>> => resource !== null)
      .map((resource) => normalizeComponentResource(resource)),
    userStyles: resources
      .map(readStyleResourceRecord)
      .filter((resource): resource is NonNullable<ReturnType<typeof readStyleResourceRecord>> => resource !== null)
      .map((resource) => normalizeStyleResource(resource)),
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

function normalizeDocumentResource(resource: NonNullable<ReturnType<typeof readDocumentResourceRecord>>) {
  return {
    ...resource,
    contentType: normalizeDocumentContentType(resource.contentType),
    slug: createDocumentSlug(resource.slug),
    title: normalizeDocumentTitle(resource.title),
  }
}

function normalizeComponentResource(resource: LiteWikiUserComponentResourceData): LiteWikiUserComponentEntity {
  return {
    ...resource,
    contentType: normalizeComponentContentType(resource.contentType),
    id: parseComponentReference(resource.path)?.relativePath ?? getComponentRelativePath(resource.path),
    kind: 'component',
    previewSource: typeof resource.previewSource === 'string' ? resource.previewSource : '',
  }
}

function normalizeStyleResource(resource: LiteWikiUserStyleResourceData): LiteWikiUserStyleEntity {
  return {
    ...resource,
    contentType: normalizeStyleContentType(resource.contentType),
    id: parseLocalStyleFilePath(resource.path)?.relativePath ?? resource.path,
    kind: 'style',
  }
}
