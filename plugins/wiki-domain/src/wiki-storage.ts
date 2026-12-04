import type { Resource, StoreReader } from '@lite-wiki/core'
import type { TFunction } from 'i18next'
import { documentsBundleId } from './content-bundles.ts'
import { buildDocumentCanonicalPathMap } from './document-model.ts'
import {
  type LiteWikiDirectory,
  type LiteWikiDocument,
  type LiteWikiUserComponentEntity,
  type LiteWikiUserStyleEntity,
  readComponentResourceRecord,
  readDirectoryResourceRecord,
  readDocumentResourceRecord,
  readStyleResourceRecord,
  readWorkspaceResources
} from './local-store.ts'
import { assertUniqueContentPaths } from './wiki-paths.ts'

type OrganizationWorkspaceState = {
  activeEntityPath: string | null
  documents: LiteWikiDocument[]
  openEntityPaths: string[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}

export function createInitialWorkspace(resourceStore: StoreReader): OrganizationWorkspaceState {
  const workspace = readWikiContent(resourceStore)
  const initialActiveEntityPath =
    workspace.documents[0]?.canonicalPath ?? workspace.userComponents[0]?.path ?? workspace.userStyles[0]?.path ?? null
  const openEntityPaths = getInitialOpenEntityPaths(
    workspace.documents,
    workspace.userComponents,
    workspace.userStyles,
    initialActiveEntityPath
  )

  return {
    activeEntityPath: initialActiveEntityPath,
    documents: workspace.documents,
    openEntityPaths,
    userComponents: workspace.userComponents,
    userStyles: workspace.userStyles
  }
}
export function suggestUntitledTitle(t: TFunction): string {
  return t('@lite-wiki/wiki-domain:newEntryTitleBase')
}

export function suggestUntitledComponentTitle(): string {
  return 'UserComponent'
}

/** 读取文档集合：记录过滤 + 校验 + canonicalPath 派生。 */
function readWorkspaceDocuments(resources: readonly Resource[]): LiteWikiDocument[] {
  const documentResources = resources
    .map((record, index) => readDocumentResourceRecord(record, index))
    .filter((resource): resource is NonNullable<ReturnType<typeof readDocumentResourceRecord>> => resource !== null)
  const canonicalPathById = buildDocumentCanonicalPathMap(documentResources)
  return documentResources.map((resource) => ({
    ...resource,
    canonicalPath: canonicalPathById.get(resource.id) as string
  }))
}

export function readWikiDocuments(resourceStore: StoreReader): LiteWikiDocument[] {
  return readWorkspaceDocuments(resourceStore.getBundle(documentsBundleId)?.entries ?? [])
}

export type WikiContent = {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
  userDirectories: LiteWikiDirectory[]
}

export function readWikiContent(resourceStore: StoreReader): WikiContent {
  const resources = readWorkspaceResources(resourceStore)
  const userComponents = resources
    .map(readComponentResourceRecord)
    .filter((resource): resource is LiteWikiUserComponentEntity => resource !== null)
  const userStyles = resources
    .map(readStyleResourceRecord)
    .filter((resource): resource is LiteWikiUserStyleEntity => resource !== null)
  const userDirectories = resources
    .map(readDirectoryResourceRecord)
    .filter((resource): resource is LiteWikiDirectory => resource !== null)
  assertUniqueContentPaths([
    ...userComponents.map((component) => component.path),
    ...userStyles.map((style) => style.path),
    ...userDirectories.map((directory) => directory.path)
  ])

  return {
    documents: readWorkspaceDocuments(resources),
    userComponents,
    userStyles,
    userDirectories
  }
}

function getInitialOpenEntityPaths(
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[],
  userStyles: LiteWikiUserStyleEntity[],
  initialActiveEntityPath: string | null
): string[] {
  const recentEntityPaths = [...documents, ...userComponents, ...userStyles]
    .toSorted((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
    .slice(0, 2)
    .map((entity) => (entity.kind === 'document' ? entity.canonicalPath : entity.path))

  if (!initialActiveEntityPath) {
    return recentEntityPaths
  }

  return [initialActiveEntityPath, ...recentEntityPaths.filter((path) => path !== initialActiveEntityPath)].slice(0, 2)
}
