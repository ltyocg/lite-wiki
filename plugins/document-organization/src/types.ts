import type { ResourceId, ResourceRecord } from '@lite-wiki/core'
import type {
  LiteWikiDocument as WikiContentDocument,
  LiteWikiEntityContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '@lite-wiki/wiki-domain/types.ts'
import type { renameComponentReferencesInWorkspace } from './component-rename.ts'
import type { resolveDocumentReferencePath } from './document-links.ts'
import type { buildDocumentCanonicalPathMap, getDocumentDescendantIds } from './document-model.ts'
import type {
  createDocumentPath,
  createDocumentSlug,
  createUniqueDocumentPath,
  getDocumentSlug,
  parseDocumentReference,
} from './document-paths.ts'
import type { commitDocumentWorkspaceMutation, deleteDocumentFromWorkspace } from './document-workspace.ts'
import type { readWorkspaceResources, syncWorkspaceResources } from './local-store.ts'
import type { createInitialWorkspace } from './wiki-storage.ts'

export type {
  LiteWikiDocumentContentType,
  LiteWikiEntityContentType,
  LiteWikiUserComponentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleContentType,
  LiteWikiUserStyleEntity,
} from '@lite-wiki/wiki-domain/types.ts'

type LiteWikiBaseResourceData = {
  createdAt: string
  source: string
  system?: boolean
  title: string
  updatedAt: string
}

export type OrganizedDocumentResourceData = LiteWikiBaseResourceData & {
  contentType?: string
  id: string
  parentId: string | null
  slug: string
}

export type OrganizedDocument = WikiContentDocument & {
  canonicalPath: string
  parentId: string | null
  slug: string
}

export type OrganizedEntity = OrganizedDocument | LiteWikiUserComponentEntity | LiteWikiUserStyleEntity

export type LiteWikiDocument = OrganizedDocument
export type LiteWikiEntity = OrganizedEntity

export type OrganizationWorkspaceState = {
  activeEntityPath: string | null
  documents: OrganizedDocument[]
  openEntityPaths: string[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}

export type EditorState = {
  contentType: LiteWikiEntityContentType
  id: string
  kind: LiteWikiEntity['kind']
  mode: 'new' | 'edit'
  originalPath: string | null
  parent: ResourceId | null
  path: string
  previewSource: string
  source: string
  title: string
}

export type WorkspaceAppProps = {
  resources: readonly ResourceRecord[]
}

export type DocumentOrganizationServices = {
  buildDocumentCanonicalPathMap: typeof buildDocumentCanonicalPathMap
  commitDocumentWorkspaceMutation: typeof commitDocumentWorkspaceMutation
  createDocumentPath: typeof createDocumentPath
  createDocumentSlug: typeof createDocumentSlug
  createInitialWorkspace: typeof createInitialWorkspace
  createUniqueDocumentPath: typeof createUniqueDocumentPath
  deleteDocumentFromWorkspace: typeof deleteDocumentFromWorkspace
  getDocumentDescendantIds: typeof getDocumentDescendantIds
  getDocumentSlug: typeof getDocumentSlug
  parseDocumentReference: typeof parseDocumentReference
  readWorkspaceResources: typeof readWorkspaceResources
  syncWorkspaceResources: typeof syncWorkspaceResources
  renameComponentReferencesInWorkspace: typeof renameComponentReferencesInWorkspace
  resolveDocumentReferencePath: typeof resolveDocumentReferencePath
}
