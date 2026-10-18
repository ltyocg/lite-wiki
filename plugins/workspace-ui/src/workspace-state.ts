import type {
  EditorState,
  LiteWikiDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '@lite-wiki/document-organization/types.ts'

export type WorkspaceSidebarMode = 'documents' | 'components'

export type WorkspaceDomainState = {
  documents: LiteWikiDocument[]
  revision: number
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}

export type WorkspaceSessionState = {
  activeEntityPath: string | null
  drafts: {
    active: EditorState
  }
  navigatorState: {
    isEditing: boolean
    sidebarTreeMode: WorkspaceSidebarMode
  }
  openTabs: string[]
}

export type WorkspacePreviewState = {
  componentPreviewRequirement: boolean | null
}

export type WorkspacePersistenceState = {
  lastSavedRevision: number
  savedPageSignature: string
  varFilesVersion: number
}

export type WorkspaceState = {
  domain: WorkspaceDomainState
  persistence: WorkspacePersistenceState
  preview: WorkspacePreviewState
  session: WorkspaceSessionState
}

export function createWorkspaceState(options: {
  activeEntityPath: string | null
  documents: LiteWikiDocument[]
  editorState: EditorState
  isEditing: boolean
  openTabs: string[]
  savedPageSignature: string
  sidebarTreeMode: WorkspaceSidebarMode
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}): WorkspaceState {
  return {
    domain: {
      documents: options.documents,
      revision: 0,
      userComponents: options.userComponents,
      userStyles: options.userStyles,
    },
    persistence: {
      lastSavedRevision: 0,
      savedPageSignature: options.savedPageSignature,
      varFilesVersion: 0,
    },
    preview: {
      componentPreviewRequirement: null,
    },
    session: {
      activeEntityPath: options.activeEntityPath,
      drafts: {
        active: options.editorState,
      },
      navigatorState: {
        isEditing: options.isEditing,
        sidebarTreeMode: options.sidebarTreeMode,
      },
      openTabs: options.openTabs,
    },
  }
}
