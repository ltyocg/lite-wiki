import type {
  EditorState,
  LiteWikiDocument,
  LiteWikiEntityPath,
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
  activeEntityPath: LiteWikiEntityPath | null
  drafts: {
    active: EditorState
  }
  navigatorState: {
    isEditing: boolean
    sidebarTreeMode: WorkspaceSidebarMode
  }
  openTabs: LiteWikiEntityPath[]
}

export type WorkspacePreviewState = {
  componentPreviewRequirement: boolean | null
  errorBoundaryState: null
  renderedRevision: number
}

export type WorkspacePersistenceState = {
  lastSavedRevision: number
  localDraftRevision: number | null
  saveStatus: 'clean' | 'dirty'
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
  activeEntityPath: LiteWikiEntityPath | null
  documents: LiteWikiDocument[]
  editorState: EditorState
  isEditing: boolean
  openTabs: LiteWikiEntityPath[]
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
      localDraftRevision: null,
      saveStatus: 'clean',
      savedPageSignature: options.savedPageSignature,
      varFilesVersion: 0,
    },
    preview: {
      componentPreviewRequirement: null,
      errorBoundaryState: null,
      renderedRevision: 0,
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
