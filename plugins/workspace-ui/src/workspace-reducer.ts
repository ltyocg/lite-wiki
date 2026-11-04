import type {
  LiteWikiDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity
} from '@lite-wiki/wiki-domain/helpers'
import { appendUniquePath } from './workspace-helpers.ts'
import type { EditorState, WorkspaceSessionState, WorkspaceSidebarMode, WorkspaceState } from './workspace-state.ts'

export type WorkspaceAction =
  | {
      type: 'editor/update'
      patch: Partial<Pick<EditorState, 'contentType' | 'parent' | 'previewSource' | 'source' | 'title'>>
    }
  | {
      type: 'entity/commit'
      activeEntityPath: string
      documents: LiteWikiDocument[]
      editorState: EditorState
      isEditing?: boolean
      openTabs: string[]
      userComponents: LiteWikiUserComponentEntity[]
      userStyles: LiteWikiUserStyleEntity[]
    }
  | {
      type: 'entity/delete'
      activeEntityPath: string | null
      documents: LiteWikiDocument[]
      editorState: EditorState
      isEditing: boolean
      openTabs: string[]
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
      type: 'session/cancel'
      activeEntityPath: string | null
      editorState: EditorState
      isEditing: boolean
      openTabs: string[]
    }
  | {
      type: 'session/open-existing'
      activeEntityPath: string
  editorState: EditorState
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
      activeEntityPath: string
      editorState: EditorState
      sidebarTreeMode: WorkspaceSidebarMode
    }

export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case 'editor/update':
      return updateWorkspace(state, {
        session: { editorState: patchFields(state.session.drafts.active, action.patch) }
      })

    case 'entity/commit':
    case 'entity/delete':
      return updateWorkspace(state, {
        domain: {
          documents: action.documents,
          userComponents: action.userComponents,
          userStyles: action.userStyles
        },
        preview: { componentPreviewRequirement: null },
        session: {
          activeEntityPath: action.activeEntityPath,
          editorState: action.editorState,
          navigatorState: { isEditing: action.isEditing ?? false },
          openTabs: action.openTabs
        }
      })

    case 'persistence/saved':
      return updateWorkspace(state, { persistence: { savedPageSignature: action.signature } })

    case 'preview/set-component-requirement':
      return updateWorkspace(state, { preview: { componentPreviewRequirement: action.value } })

    case 'session/cancel':
      return updateWorkspace(state, {
        session: {
          activeEntityPath: action.activeEntityPath,
          editorState: action.editorState,
          navigatorState: { isEditing: action.isEditing },
          openTabs: action.openTabs
        }
      })

    case 'session/open-existing':
      return updateWorkspace(state, {
        preview:
          action.activeEntityPath === state.session.activeEntityPath
            ? undefined
            : { componentPreviewRequirement: null },
        session: {
          activeEntityPath: action.activeEntityPath,
          editorState: action.editorState,
          navigatorState: { isEditing: false, sidebarTreeMode: action.sidebarTreeMode },
          openTabs: appendUniquePath(state.session.openTabs, action.activeEntityPath)
        }
      })

    case 'session/set-editing':
      return updateWorkspace(state, { session: { navigatorState: { isEditing: action.value } } })

    case 'session/set-sidebar-mode':
      return updateWorkspace(state, { session: { navigatorState: { sidebarTreeMode: action.value } } })

    case 'session/start-new':
      return updateWorkspace(state, {
        session: {
          activeEntityPath: action.activeEntityPath,
          editorState: action.editorState,
          navigatorState: { isEditing: true, sidebarTreeMode: action.sidebarTreeMode },
          openTabs: appendUniquePath(state.session.openTabs, action.activeEntityPath)
        }
      })

    default:
      return state
  }
}

type SessionPatch = Partial<Pick<WorkspaceSessionState, 'activeEntityPath' | 'openTabs'>> & {
  editorState?: EditorState
  navigatorState?: Partial<WorkspaceSessionState['navigatorState']>
}

type WorkspacePatch = {
  domain?: Partial<WorkspaceState['domain']>
  persistence?: Partial<WorkspaceState['persistence']>
  preview?: Partial<WorkspaceState['preview']>
  session?: SessionPatch
}

/** 明确按工作区分支更新；数组和实体只按引用比较，不递归合并。 */
function updateWorkspace(state: WorkspaceState, patch: WorkspacePatch): WorkspaceState {
  return patchFields(state, {
    domain: patchFields(state.domain, patch.domain),
    persistence: patchFields(state.persistence, patch.persistence),
    preview: patchFields(state.preview, patch.preview),
    session: patch.session ? updateSession(state.session, patch.session) : state.session
  })
}

function updateSession(session: WorkspaceSessionState, patch: SessionPatch): WorkspaceSessionState {
  const { editorState, navigatorState, ...fields } = patch
  return patchFields(session, {
    ...fields,
    drafts: editorState ? patchFields(session.drafts, { active: editorState }) : session.drafts,
    navigatorState: patchFields(session.navigatorState, navigatorState)
  })
}

/** 没有字段变化就返回原对象，变化时只浅拷贝当前层。 */
function patchFields<T extends object>(current: T, patch?: Partial<NoInfer<T>>): T {
  if (!patch || Object.entries(patch).every(([key, value]) => Object.is(current[key as keyof T], value))) {
    return current
  }
  return { ...current, ...patch }
}
