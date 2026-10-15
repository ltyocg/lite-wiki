import { renameComponentReferencesInWorkspace } from './component-rename.ts'
import { resolveDocumentReferencePath } from './document-links.ts'
import { buildDocumentCanonicalPathMap, getDocumentDescendantIds } from './document-model.ts'
import {
  createDocumentPath,
  createDocumentSlug,
  createUniqueDocumentPath,
  getDocumentSlug,
  parseDocumentReference,
} from './document-paths.ts'
import { commitDocumentWorkspaceMutation, deleteDocumentFromWorkspace } from './document-workspace.ts'
import { readWorkspaceSeeds, replaceWorkspaceResourceEntries } from './local-store.ts'
import { createInitialWorkspace } from './wiki-storage.ts'

export const documentOrganizationServices = {
  buildDocumentCanonicalPathMap,
  commitDocumentWorkspaceMutation,
  createDocumentPath,
  createDocumentSlug,
  createInitialWorkspace,
  createUniqueDocumentPath,
  deleteDocumentFromWorkspace,
  getDocumentDescendantIds,
  getDocumentSlug,
  parseDocumentReference,
  readWorkspaceSeeds,
  replaceWorkspaceResourceEntries,
  renameComponentReferencesInWorkspace,
  resolveDocumentReferencePath,
} as const

export type { DocumentOrganizationServices } from './types.ts'
