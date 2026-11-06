import type { ResourceStore } from '@lite-wiki/core'
import type { TFunction } from 'i18next'
import type { Dispatch, SetStateAction } from 'react'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { type WorkspaceShellDependencies } from './api.ts'
import type { WorkspaceDomainServices, WorkspaceUiActions } from './workspace-commands.ts'
import {
  canLeaveCurrentEditor,
  createPageSnapshotSignature,
  getActiveEntity,
  isEditorDirty
} from './workspace-helpers.ts'
import type { WorkspaceState } from './workspace-state.ts'
import { updateWorkspace } from './workspace-update.ts'

export type WorkspaceCommands = {
  applyWorkspaceState(next: WorkspaceState): void
  cancelEditing(): void
  createComponent(options?: { directory?: string }): void
  createDocument(options?: { parentId?: string | null; path?: string; title?: string }): void
  deleteEntity(): void
  openEntity(path: string): void
  saveEntry(): void
  saveWorkspace(): void
}

/** 把 workspace-commands 的纯命令结果接到状态更新与资源写回：出错弹窗，成功应用下一状态。 */
export function useWorkspaceCommands(options: {
  application: WorkspaceShellDependencies['application']
  domain: WorkspaceDomainServices
  resourceStore: ResourceStore
  setWorkspace: Dispatch<SetStateAction<WorkspaceState>>
  t: TFunction
  workspace: WorkspaceState
  workspaceUi: WorkspaceUiActions
}): WorkspaceCommands {
  const { application, domain, resourceStore, setWorkspace, t, workspace, workspaceUi } = options
  const workspaceRef = useRef(workspace)
  useLayoutEffect(() => {
    workspaceRef.current = workspace
  }, [workspace])

  return useMemo(
    () =>
      createWorkspaceCommands({
        application,
        domain,
        resourceStore,
        setWorkspace,
        t,
        workspaceUi,
        readWorkspace: () => workspaceRef.current
      }),
    [application, domain, resourceStore, setWorkspace, t, workspaceUi]
  )
}

/** 回调保持身份稳定，执行时读取最新已提交的工作区，避免旧闭包影响导航或保存。 */
function createWorkspaceCommands(options: {
  application: WorkspaceShellDependencies['application']
  domain: WorkspaceDomainServices
  resourceStore: ResourceStore
  setWorkspace: Dispatch<SetStateAction<WorkspaceState>>
  t: TFunction
  workspaceUi: WorkspaceUiActions
  readWorkspace(): WorkspaceState
}): WorkspaceCommands {
  const { application, domain, resourceStore, setWorkspace, t, workspaceUi, readWorkspace } = options
  const isDirty = () => {
    const workspace = readWorkspace()
    return isEditorDirty(workspace.session.activeDraft, getActiveEntity(workspace))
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

  // 实体集合变更的命令结果先写回 store 再应用状态和保存签名，保证 store 与签名一致。
  const applyWorkspaceState = (next: WorkspaceState): void => {
    if (next.domain !== readWorkspace().domain) {
      const signature = syncWorkspaceState(next.domain.documents, next.domain.userComponents, next.domain.userStyles)
      setWorkspace(updateWorkspace(next, { persistence: { savedPageSignature: signature } }))
      return
    }

    setWorkspace(next)
  }

  const runCommand = (result: ReturnType<WorkspaceUiActions['cancelEditing']>): void => {
    if (result?.error) {
      window.alert(result.error)
      return
    }
    if (result?.state) applyWorkspaceState(result.state)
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
    const activeEntity = getActiveEntity(workspace)
    if (workspace.session.activeDraft.mode !== 'new' && activeEntity) {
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
      if (!result?.state) return

      signature = syncWorkspaceState(
        result.state.domain.documents,
        result.state.domain.userComponents,
        result.state.domain.userStyles
      )
      setWorkspace(updateWorkspace(result.state, { persistence: { savedPageSignature: signature } }))
    } else {
      setWorkspace((current) => updateWorkspace(current, { persistence: { savedPageSignature: signature } }))
    }

    application.saveHtml({ title: document.title })
  }

  return {
    applyWorkspaceState,
    cancelEditing,
    createComponent,
    createDocument,
    deleteEntity,
    openEntity,
    saveEntry,
    saveWorkspace
  }
}
