import type { ResourceStore } from '@lite-wiki/core'
import type { TFunction } from 'i18next'
import type { Dispatch } from 'react'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { type WorkspaceShellDependencies } from './api.ts'
import { canLeaveCurrentEditor, createPageSnapshotSignature, isEditorDirty } from './layout-helpers.ts'
import type { WorkspaceCommandResult, WorkspaceDomainServices, WorkspaceUiActions } from './workspace-commands.ts'
import type { WorkspaceAction } from './workspace-reducer.ts'
import { getActiveDraft, getActiveEntity } from './workspace-selectors.ts'
import type { WorkspaceState } from './workspace-state.ts'

export type WorkspaceCommands = {
  cancelEditing(): void
  commitWorkspaceAction(action: WorkspaceAction): void
  createComponent(options?: { directory?: string }): void
  createDocument(options?: { parentId?: string | null; path?: string; title?: string }): void
  deleteEntity(): void
  openEntity(path: string): void
  saveEntry(): void
  saveWorkspace(): void
}

/** 把 workspace-commands 的纯命令结果接到 dispatch 与资源写回：出错弹窗，成功派发动作。 */
export function useWorkspaceCommands(options: {
  application: WorkspaceShellDependencies['application']
  dispatch: Dispatch<WorkspaceAction>
  domain: WorkspaceDomainServices
  resourceStore: ResourceStore
  t: TFunction
  workspace: WorkspaceState
  workspaceUi: WorkspaceUiActions
}): WorkspaceCommands {
  const { application, dispatch, domain, resourceStore, t, workspace, workspaceUi } = options
  const workspaceRef = useRef(workspace)
  useLayoutEffect(() => {
    workspaceRef.current = workspace
  }, [workspace])

  return useMemo(
    () =>
      createWorkspaceCommands({
        application,
        dispatch,
        domain,
        resourceStore,
        t,
        workspaceUi,
        readWorkspace: () => workspaceRef.current
      }),
    [application, dispatch, domain, resourceStore, t, workspaceUi]
  )
}

/** 回调保持身份稳定，执行时读取最新已提交的工作区，避免旧闭包影响导航或保存。 */
function createWorkspaceCommands(options: {
  application: WorkspaceShellDependencies['application']
  dispatch: Dispatch<WorkspaceAction>
  domain: WorkspaceDomainServices
  resourceStore: ResourceStore
  t: TFunction
  workspaceUi: WorkspaceUiActions
  readWorkspace(): WorkspaceState
}): WorkspaceCommands {
  const { application, dispatch, domain, resourceStore, t, workspaceUi, readWorkspace } = options
  const isDirty = () => {
    const workspace = readWorkspace()
    return isEditorDirty(getActiveDraft(workspace), getActiveEntity(workspace))
  }

  const syncWorkspaceState = (
    nextDocuments: WorkspaceState['domain']['documents'],
    nextUserComponents: WorkspaceState['domain']['userComponents'],
    nextUserStyles: WorkspaceState['domain']['userStyles']
  ): string => {
    domain.syncWorkspaceResources(resourceStore, {
      documents: nextDocuments,
      userComponents: nextUserComponents,
      userStyles: nextUserStyles
    })
    return createPageSnapshotSignature({
      documents: nextDocuments,
      userComponents: nextUserComponents,
      userStyles: nextUserStyles
    })
  }

  // 实体集合变更的动作先写回 store 再派发保存签名，保证 store 与签名一致。
  const commitWorkspaceAction = (action: WorkspaceAction): void => {
    if (action.type === 'entity/commit' || action.type === 'entity/delete') {
      const signature = syncWorkspaceState(action.documents, action.userComponents, action.userStyles)
      dispatch(action)
      dispatch({ signature, type: 'persistence/saved' })
      return
    }

    dispatch(action)
  }

  const runCommand = (result: WorkspaceCommandResult): void => {
    if (result?.error) {
      window.alert(result.error)
      return
    }
    if (result?.action) commitWorkspaceAction(result.action)
  }

  const createDocument = (createOptions?: { parentId?: string | null; path?: string; title?: string }) => {
    if (!canLeaveCurrentEditor(isDirty(), t)) return
    runCommand(workspaceUi.createDocumentDraft(readWorkspace(), createOptions, t))
  }

  const createComponent = (createOptions?: { directory?: string }) => {
    if (!canLeaveCurrentEditor(isDirty(), t)) return
    runCommand(workspaceUi.createComponentDraft(readWorkspace(), createOptions?.directory, t))
  }

  const openEntity = (path: string) => {
    if (!canLeaveCurrentEditor(isDirty(), t)) return
    runCommand(workspaceUi.openEntityCommand(readWorkspace(), path, t))
  }

  const saveEntry = () => {
    runCommand(workspaceUi.commitEditorDraft(readWorkspace(), t))
  }

  const cancelEditing = () => {
    runCommand(workspaceUi.cancelEditing(readWorkspace()))
  }

  const deleteEntity = () => {
    const workspace = readWorkspace()
    const editorState = getActiveDraft(workspace)
    const activeEntity = getActiveEntity(workspace)
    if (editorState.mode !== 'new' && activeEntity) {
      if (!window.confirm(t('confirmDeleteEntry', { title: activeEntity.title }))) return
    }

    runCommand(workspaceUi.deleteActiveEntity(workspace, t))
  }

  const saveWorkspace = () => {
    const workspace = readWorkspace()
    const { documents, userComponents, userStyles } = workspace.domain
    let signature = createPageSnapshotSignature({ documents, userComponents, userStyles })
    if (isDirty()) {
      const result = workspaceUi.commitEditorDraft(workspace, t)
      if (result?.error) {
        window.alert(result.error)
        return
      }
      if (!result?.action || result.action.type !== 'entity/commit') return

      signature = syncWorkspaceState(result.action.documents, result.action.userComponents, result.action.userStyles)
      dispatch(result.action)
    }

    application.saveHtml({ title: document.title })
    dispatch({ signature, type: 'persistence/saved' })
  }

  return {
    cancelEditing,
    commitWorkspaceAction,
    createComponent,
    createDocument,
    deleteEntity,
    openEntity,
    saveEntry,
    saveWorkspace
  }
}
