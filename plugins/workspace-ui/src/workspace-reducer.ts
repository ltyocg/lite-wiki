import type {
  EditorState,
  LiteWikiDocument,
  LiteWikiEntityPath,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '@lite-wiki/document-organization/types.ts'
import type { WorkspaceSidebarMode, WorkspaceState } from './workspace-state.ts'

export type WorkspaceAction =
  | {
      type: 'editor/update'
      patch: Partial<Pick<EditorState, 'contentType' | 'parent' | 'previewSource' | 'source' | 'title'>>
    }
  | {
      type: 'entity/commit'
      activeEntityPath: LiteWikiEntityPath
      documents: LiteWikiDocument[]
      editorState: EditorState
      isEditing?: boolean
      openTabs: LiteWikiEntityPath[]
      userComponents: LiteWikiUserComponentEntity[]
      userStyles: LiteWikiUserStyleEntity[]
    }
  | {
      type: 'entity/delete'
      activeEntityPath: LiteWikiEntityPath | null
      documents: LiteWikiDocument[]
      editorState: EditorState
      isEditing: boolean
      openTabs: LiteWikiEntityPath[]
      userComponents: LiteWikiUserComponentEntity[]
      userStyles: LiteWikiUserStyleEntity[]
    }
  | {
      type: 'persistence/saved'
      signature: string
    }
  | {
      type: 'preview/set-component-requirement'
      value: boolean | null
    }
  | {
      type: 'runtime/variables-changed'
    }
  | {
      type: 'session/cancel'
      activeEntityPath: LiteWikiEntityPath | null
      editorState: EditorState
      isEditing: boolean
      openTabs: LiteWikiEntityPath[]
    }
  | {
      type: 'session/open-existing'
      activeEntityPath: LiteWikiEntityPath
      sidebarTreeMode: WorkspaceSidebarMode
    }
  | {
      type: 'session/set-editing'
      value: boolean
    }
  | {
      type: 'session/set-sidebar-mode'
      value: WorkspaceSidebarMode
    }
  | {
      type: 'session/start-new'
      activeEntityPath: LiteWikiEntityPath
      editorState: EditorState
      sidebarTreeMode: WorkspaceSidebarMode
    }
  | {
      type: 'session/sync-editor'
      editorState: EditorState
    }

export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case 'editor/update':
      return {
        ...state,
        persistence: {
          ...state.persistence,
          saveStatus: 'dirty',
          localDraftRevision: state.domain.revision,
        },
        session: {
          ...state.session,
          drafts: {
            active: {
              ...state.session.drafts.active,
              ...action.patch,
            },
          },
        },
      }

    case 'entity/commit': {
      const revision = state.domain.revision + 1
      return {
        ...state,
        domain: {
          documents: action.documents,
          revision,
          userComponents: action.userComponents,
          userStyles: action.userStyles,
        },
        persistence: {
          ...state.persistence,
          saveStatus: 'dirty',
          localDraftRevision: revision,
        },
        preview: {
          ...state.preview,
          componentPreviewRequirement: null,
          renderedRevision: revision,
        },
        session: {
          ...state.session,
          activeEntityPath: action.activeEntityPath,
          drafts: {
            active: action.editorState,
          },
          navigatorState: {
            ...state.session.navigatorState,
            isEditing: action.isEditing ?? false,
          },
          openTabs: action.openTabs,
        },
      }
    }

    case 'entity/delete': {
      const revision = state.domain.revision + 1
      return {
        ...state,
        domain: {
          documents: action.documents,
          revision,
          userComponents: action.userComponents,
          userStyles: action.userStyles,
        },
        persistence: {
          ...state.persistence,
          saveStatus: 'dirty',
          localDraftRevision: revision,
        },
        preview: {
          ...state.preview,
          componentPreviewRequirement: null,
          renderedRevision: revision,
        },
        session: {
          ...state.session,
          activeEntityPath: action.activeEntityPath,
          drafts: {
            active: action.editorState,
          },
          navigatorState: {
            ...state.session.navigatorState,
            isEditing: action.isEditing,
          },
          openTabs: action.openTabs,
        },
      }
    }

    case 'persistence/saved':
      return {
        ...state,
        persistence: {
          ...state.persistence,
          lastSavedRevision: state.domain.revision,
          localDraftRevision: null,
          saveStatus: 'clean',
          savedPageSignature: action.signature,
        },
      }

    case 'preview/set-component-requirement':
      return {
        ...state,
        preview: {
          ...state.preview,
          componentPreviewRequirement: action.value,
        },
      }

    case 'runtime/variables-changed':
      return {
        ...state,
        persistence: {
          ...state.persistence,
          saveStatus: 'dirty',
          varFilesVersion: state.persistence.varFilesVersion + 1,
        },
      }

    case 'session/cancel':
      return {
        ...state,
        persistence: getPersistenceAfterDiscard(state),
        session: {
          ...state.session,
          activeEntityPath: action.activeEntityPath,
          drafts: {
            active: action.editorState,
          },
          navigatorState: {
            ...state.session.navigatorState,
            isEditing: action.isEditing,
          },
          openTabs: action.openTabs,
        },
      }

    case 'session/open-existing':
      return {
        ...state,
        persistence: getPersistenceAfterDiscard(state),
        session: {
          ...state.session,
          activeEntityPath: action.activeEntityPath,
          navigatorState: {
            ...state.session.navigatorState,
            isEditing: false,
            sidebarTreeMode: action.sidebarTreeMode,
          },
          openTabs: [
            action.activeEntityPath,
            ...state.session.openTabs.filter((path) => path !== action.activeEntityPath),
          ],
        },
      }

    case 'session/set-editing':
      return {
        ...state,
        session: {
          ...state.session,
          navigatorState: {
            ...state.session.navigatorState,
            isEditing: action.value,
          },
        },
      }

    case 'session/set-sidebar-mode':
      return {
        ...state,
        session: {
          ...state.session,
          navigatorState: {
            ...state.session.navigatorState,
            sidebarTreeMode: action.value,
          },
        },
      }

    case 'session/start-new':
      return {
        ...state,
        persistence: {
          ...state.persistence,
          saveStatus: 'dirty',
          localDraftRevision: state.domain.revision,
        },
        session: {
          ...state.session,
          activeEntityPath: action.activeEntityPath,
          drafts: {
            active: action.editorState,
          },
          navigatorState: {
            isEditing: true,
            sidebarTreeMode: action.sidebarTreeMode,
          },
          openTabs: [
            action.activeEntityPath,
            ...state.session.openTabs.filter((path) => path !== action.activeEntityPath),
          ],
        },
      }

    case 'session/sync-editor':
      return {
        ...state,
        session: {
          ...state.session,
          drafts: {
            active: action.editorState,
          },
        },
      }

    default:
      return state
  }
}

function getPersistenceAfterDiscard(state: WorkspaceState): WorkspaceState['persistence'] {
  const hasUnsavedDomainRevision = state.domain.revision !== state.persistence.lastSavedRevision
  return {
    ...state.persistence,
    localDraftRevision: hasUnsavedDomainRevision ? state.domain.revision : null,
    saveStatus: hasUnsavedDomainRevision ? 'dirty' : 'clean',
  }
}
