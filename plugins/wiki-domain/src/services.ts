import { renameComponentReferencesInWorkspace } from './component-rename.ts'
import { resolveDocumentReferencePath } from './document-links.ts'
import { buildDocumentCanonicalPathMap, getDocumentDescendantIds } from './document-model.ts'
import {
  createDocumentPath,
  createDocumentSlug,
  createUniqueDocumentPath,
  getDocumentSlug,
  parseDocumentReference
} from './document-paths.ts'
import { commitDocumentWorkspaceMutation, deleteDocumentFromWorkspace } from './document-workspace.ts'
import { createWikiEntityId } from './entity-id.ts'
import { readWorkspaceResources, syncWorkspaceResources } from './local-store.ts'
import { normalizeTitle } from './wiki-content.ts'
import {
  assertUniqueContentPaths,
  createComponentPath,
  createUniqueComponentPath,
  getComponentFileName,
  getComponentRelativePath
} from './wiki-paths.ts'
import { createInitialWorkspace } from './wiki-storage.ts'

export const wikiDomainServices = {
  assertUniqueContentPaths,
  buildDocumentCanonicalPathMap,
  commitDocumentWorkspaceMutation,
  createComponentPath,
  createDocumentPath,
  createDocumentSlug,
  createInitialWorkspace,
  createUniqueComponentPath,
  createUniqueDocumentPath,
  createWikiEntityId,
  deleteDocumentFromWorkspace,
  getComponentFileName,
  getComponentRelativePath,
  getDocumentDescendantIds,
  getDocumentSlug,
  normalizeTitle,
  parseDocumentReference,
  readWorkspaceResources,
  renameComponentReferencesInWorkspace,
  resolveDocumentReferencePath,
  syncWorkspaceResources
} as const

export type WikiDomainServices = typeof wikiDomainServices
