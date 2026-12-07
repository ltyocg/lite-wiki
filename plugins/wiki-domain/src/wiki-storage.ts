import type { Resource, StoreReader } from '@lite-wiki/core'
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
  readWorkspaceResourceGroups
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
  const { documentResources, fileResources } = readWorkspaceResourceGroups(resourceStore)
  const userComponents: LiteWikiUserComponentEntity[] = []
  const userStyles: LiteWikiUserStyleEntity[] = []
  const userDirectories: LiteWikiDirectory[] = []
  const paths: string[] = []

  for (const record of fileResources) {
    const resourceType = record.fields.resourceType
    if (resourceType === 'component') {
      const component = readComponentResourceRecord(record)
      if (component) {
        userComponents.push(component)
        paths.push(component.path)
      }
    } else if (resourceType === 'style') {
      const style = readStyleResourceRecord(record)
      if (style) {
        userStyles.push(style)
        paths.push(style.path)
      }
    } else if (resourceType === 'directory') {
      const directory = readDirectoryResourceRecord(record)
      if (directory) {
        userDirectories.push(directory)
        paths.push(directory.path)
      }
    }
  }
  assertUniqueContentPaths(paths)

  return {
    documents: readWorkspaceDocuments(documentResources),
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
