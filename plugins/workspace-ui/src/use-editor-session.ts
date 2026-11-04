import type { TFunction } from 'i18next'
import type { Dispatch } from 'react'
import { useEffect, useEffectEvent } from 'react'
import { buildEditorState, isEditorDirty } from './layout-helpers.ts'
import type { WorkspaceUiActions } from './workspace-commands.ts'
import type { WorkspaceAction } from './workspace-reducer.ts'
import { getActiveDraft, getActiveEntity, getEntityPath } from './workspace-selectors.ts'
import type { WorkspaceState } from './workspace-state.ts'

/** 自动保存脏草稿，并为空工作区选择初始条目。导航命令负责同步切换草稿。 */
export function useEditorSession(options: {
  commitWorkspaceAction(action: WorkspaceAction): void
  dispatch: Dispatch<WorkspaceAction>
  t: TFunction
  workspace: WorkspaceState
  workspaceUi: WorkspaceUiActions
}): void {
  const { commitWorkspaceAction, dispatch, t, workspace, workspaceUi } = options
  const { documents, userComponents, userStyles } = workspace.domain
  const { activeEntityPath } = workspace.session
  const editorState = getActiveDraft(workspace)
  const isDirty = isEditorDirty(editorState, getActiveEntity(workspace))

  const autoSaveEditor = useEffectEvent(() => {
    const result = workspaceUi.commitEditorDraft(workspace, t, undefined, { keepEditing: true })
    if (result?.action) commitWorkspaceAction(result.action)
  })

  useEffect(() => {
    if (!isDirty) return

    const timer = window.setTimeout(autoSaveEditor, 250)
    return () => window.clearTimeout(timer)
  }, [editorState, isDirty])

  useEffect(() => {
    if (!activeEntityPath) {
      const fallbackEntity = documents[0] ?? userComponents[0] ?? userStyles[0] ?? null
      if (fallbackEntity) {
        dispatch({
          activeEntityPath: getEntityPath(fallbackEntity),
          editorState: buildEditorState(fallbackEntity),
          sidebarTreeMode: fallbackEntity.kind === 'document' ? 'documents' : 'components',
          type: 'session/open-existing'
        })
      } else {
        const result = workspaceUi.createDocumentDraft(workspace, undefined, t)
        if (result?.action) dispatch(result.action)
      }
    }
  }, [activeEntityPath, dispatch, documents, t, userComponents, userStyles, workspace, workspaceUi])
}
