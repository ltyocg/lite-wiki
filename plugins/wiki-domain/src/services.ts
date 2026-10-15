import { renameComponentReferencesInWorkspace } from './component-rename.ts'
import { resolveDocumentReferencePath } from './document-links.ts'
import { buildDocumentCanonicalPathMap, createDocumentId, getDocumentDescendantIds } from './document-model.ts'
import { commitDocumentWorkspaceMutation, deleteDocumentFromWorkspace } from './document-workspace.ts'
import { normalizeTitle } from './wiki-content.ts'
import {
  createComponentPath,
  createDocumentPath,
  createDocumentSlug,
  createUniqueComponentPath,
  createUniqueDocumentPath,
  getComponentFileName,
  getComponentRelativePath,
  getDocumentSlug,
  parseDocumentReference,
} from './wiki-paths.ts'
import { createInitialWorkspace } from './wiki-storage.ts'

export const wikiDomainServices = {
  buildDocumentCanonicalPathMap,
  commitDocumentWorkspaceMutation,
  createComponentPath,
  createDocumentId,
  createDocumentPath,
  createDocumentSlug,
  createInitialWorkspace,
  createUniqueComponentPath,
  createUniqueDocumentPath,
  deleteDocumentFromWorkspace,
  getComponentFileName,
  getComponentRelativePath,
  getDocumentDescendantIds,
  getDocumentSlug,
  normalizeTitle,
  parseDocumentReference,
  renameComponentReferencesInWorkspace,
  resolveDocumentReferencePath,
} as const

export type WikiDomainServices = typeof wikiDomainServices
