import type { TFunction } from 'i18next'
import { useEffect, useEffectEvent } from 'react'
import type { WorkspaceUiActions } from './workspace-commands.ts'
import { buildEditorState, getActiveEntity, getEntityPath, isEditorDirty } from './workspace-helpers.ts'
import type { WorkspaceState } from './workspace-state.ts'
import type { WorkspacePatch } from './workspace-update.ts'

/** 自动保存脏草稿，并为空工作区选择初始条目。导航命令负责同步切换草稿。 */
export function useEditorSession(options: {
  applyWorkspaceState(next: WorkspaceState): void
  patchWorkspace(patch: WorkspacePatch): void
  t: TFunction
  workspace: WorkspaceState
  workspaceUi: WorkspaceUiActions
}): void {
  const { applyWorkspaceState, patchWorkspace, t, workspace, workspaceUi } = options
  const { documents, userComponents, userStyles } = workspace.domain
  const { activeEntityPath } = workspace.session
  const activeDraft = workspace.session.activeDraft
  const isDirty = isEditorDirty(activeDraft, getActiveEntity(workspace))

  const autoSaveEditor = useEffectEvent(() => {
    const result = workspaceUi.commitEditorDraft(workspace, t, undefined, { keepEditing: true })
    if (result?.state) applyWorkspaceState(result.state)
  })

  useEffect(() => {
    if (!isDirty) return

    const timer = window.setTimeout(autoSaveEditor, 250)
    return () => window.clearTimeout(timer)
  }, [activeDraft, isDirty])

  useEffect(() => {
    if (!activeEntityPath) {
      const fallbackEntity = documents[0] ?? userComponents[0] ?? userStyles[0] ?? null
      if (fallbackEntity) {
        patchWorkspace({
          session: {
            activeDraft: buildEditorState(fallbackEntity),
            activeEntityPath: getEntityPath(fallbackEntity),
            isEditing: false,
            sidebarTreeMode: fallbackEntity.kind === 'document' ? 'documents' : 'components'
          }
        })
      } else {
        const result = workspaceUi.createDocumentDraft(workspace, undefined, t)
        if (result?.state) applyWorkspaceState(result.state)
      }
    }
  }, [
    activeEntityPath,
    applyWorkspaceState,
    documents,
    patchWorkspace,
    t,
    userComponents,
    userStyles,
    workspace,
    workspaceUi
  ])
}
