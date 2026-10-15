import type { ApplicationResourceEntry } from '@lite-wiki/core'
import type {
  LiteWikiComponentPath,
  LiteWikiDocument as WikiContentDocument,
  LiteWikiDocumentPath,
  LiteWikiEntityContentType,
  LiteWikiEntityPath,
  LiteWikiUserComponentEntity,
  LiteWikiUserComponentSeed,
  LiteWikiUserStyleEntity,
  LiteWikiUserStyleSeed,
} from '@lite-wiki/wiki-domain/types.ts'

export type {
  LiteWikiComponentPath,
  LiteWikiDocumentContentType,
  LiteWikiDocumentPath,
  LiteWikiEntityContentType,
  LiteWikiEntityPath,
  LiteWikiLocalStylePath,
  LiteWikiUserComponentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserComponentSeed,
  LiteWikiUserStyleContentType,
  LiteWikiUserStyleEntity,
  LiteWikiUserStyleSeed,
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
  canonicalPath: LiteWikiDocumentPath
  parentId: string | null
  slug: string
}

export type OrganizedEntity = OrganizedDocument | LiteWikiUserComponentEntity | LiteWikiUserStyleEntity

export type LiteWikiDocument = OrganizedDocument
export type LiteWikiEntity = OrganizedEntity

export type OrganizationWorkspaceSeeds = {
  components?: LiteWikiUserComponentSeed[]
  documents: OrganizedDocumentSeed[]
  styles?: LiteWikiUserStyleSeed[]
}

export type OrganizationWorkspaceState = {
  activeEntityPath: LiteWikiEntityPath | null
  documents: OrganizedDocument[]
  openEntityPaths: LiteWikiEntityPath[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}

export type EditorState = {
  contentType: LiteWikiEntityContentType
  id: string
  kind: LiteWikiEntity['kind']
  mode: 'new' | 'edit'
  originalPath: LiteWikiEntityPath | null
  parent: string | LiteWikiComponentPath | null
  path: LiteWikiEntityPath
  previewSource: string
  source: string
  title: string
}

export type WorkspaceAppProps = {
  seeds: OrganizationWorkspaceSeeds
}

export type StoredVariableResource = Pick<ApplicationResourceEntry, 'attributes' | 'path' | 'text' | 'type'>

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
  readWorkspaceSeeds: typeof import('./local-store.ts').readWorkspaceSeeds
  replaceWorkspaceResourceEntries: typeof import('./local-store.ts').replaceWorkspaceResourceEntries
  renameComponentReferencesInWorkspace: typeof import('./component-rename.ts').renameComponentReferencesInWorkspace
  resolveDocumentReferencePath: typeof import('./document-links.ts').resolveDocumentReferencePath
}
