import type { ResourceId, ResourceRecord } from '@lite-wiki/core'
import type {
  LiteWikiDocument as WikiContentDocument,
  LiteWikiEntityContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '@lite-wiki/wiki-domain/types.ts'

export type {
  LiteWikiDocumentContentType,
  LiteWikiEntityContentType,
  LiteWikiUserComponentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleContentType,
  LiteWikiUserStyleEntity,
} from '@lite-wiki/wiki-domain/types.ts'

type LiteWikiBaseSeed = {
  createdAt: string
  source: string
  system?: boolean
  title: string
  updatedAt: string
}

export type OrganizedDocumentSeed = LiteWikiBaseSeed & {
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

export type StoredVariableResource = ResourceRecord

export type DocumentOrganizationServices = {
  buildDocumentCanonicalPathMap: typeof import('./document-model.ts').buildDocumentCanonicalPathMap
  commitDocumentWorkspaceMutation: typeof import('./document-workspace.ts').commitDocumentWorkspaceMutation
  createDocumentPath: typeof import('./document-paths.ts').createDocumentPath
  createDocumentSlug: typeof import('./document-paths.ts').createDocumentSlug
  createInitialWorkspace: typeof import('./wiki-storage.ts').createInitialWorkspace
  createUniqueDocumentPath: typeof import('./document-paths.ts').createUniqueDocumentPath
  deleteDocumentFromWorkspace: typeof import('./document-workspace.ts').deleteDocumentFromWorkspace
  getDocumentDescendantIds: typeof import('./document-model.ts').getDocumentDescendantIds
  getDocumentSlug: typeof import('./document-paths.ts').getDocumentSlug
  parseDocumentReference: typeof import('./document-paths.ts').parseDocumentReference
  readWorkspaceResources: typeof import('./local-store.ts').readWorkspaceResources
  syncWorkspaceResources: typeof import('./local-store.ts').syncWorkspaceResources
  renameComponentReferencesInWorkspace: typeof import('./component-rename.ts').renameComponentReferencesInWorkspace
  resolveDocumentReferencePath: typeof import('./document-links.ts').resolveDocumentReferencePath
}
