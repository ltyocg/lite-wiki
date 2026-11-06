import type { EditorState, WorkspaceState } from './workspace-state.ts'

export type WorkspacePatch = {
  domain?: Partial<WorkspaceState['domain']>
  persistence?: Partial<WorkspaceState['persistence']>
  preview?: Partial<WorkspaceState['preview']>
  session?: Partial<WorkspaceState['session']>
}

/** 明确按工作区分支更新；数组和实体只按引用比较，不递归合并。 */
export function updateWorkspace(state: WorkspaceState, patch: WorkspacePatch): WorkspaceState {
  return patchFields(state, {
    domain: patchFields(state.domain, patch.domain),
    persistence: patchFields(state.persistence, patch.persistence),
    preview: patchFields(state.preview, patch.preview),
    session: patch.session ? patchFields(state.session, patch.session) : state.session
  })
}

/** 草稿局部更新；没有字段变化时保持引用不变。 */
export function updateWorkspaceDraft(state: WorkspaceState, partial: Partial<EditorState>): WorkspaceState {
  return updateWorkspace(state, { session: { activeDraft: patchFields(state.session.activeDraft, partial) } })
}

/** 没有字段变化就返回原对象，变化时只浅拷贝当前层。 */
function patchFields<T extends object>(current: T, patch?: Partial<NoInfer<T>>): T {
  if (!patch || Object.entries(patch).every(([key, value]) => Object.is(current[key as keyof T], value))) {
    return current
  }
  return { ...current, ...patch }
}
