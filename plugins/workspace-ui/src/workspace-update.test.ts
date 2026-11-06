import { createWikiEntityId } from '@lite-wiki/wiki-domain/helpers'
import { expect, test } from 'vitest'
import { createWorkspaceState, type EditorState } from './workspace-state.ts'
import { updateWorkspace, updateWorkspaceDraft } from './workspace-update.ts'

const editorState: EditorState = {
  contentType: 'text/mdx',
  id: createWikiEntityId(),
  kind: 'document',
  mode: 'new',
  originalPath: null,
  parent: null,
  path: '新建文档',
  previewSource: '',
  source: '# 新建文档',
  title: '新建文档'
}

function createState() {
  return createWorkspaceState({
    activeDraft: editorState,
    activeEntityPath: editorState.path,
    documents: [],
    isEditing: false,
    openTabs: [editorState.path],
    savedPageSignature: 'saved',
    sidebarTreeMode: 'documents',
    userComponents: [],
    userStyles: []
  })
}

test('回写相同的预览需求、保存签名和草稿字段不创建新工作区', () => {
  const state = createState()
  expect(updateWorkspace(state, { preview: { componentPreviewRequirement: null } })).toBe(state)
  expect(updateWorkspace(state, { persistence: { savedPageSignature: 'saved' } })).toBe(state)
  expect(updateWorkspace(state, { session: { isEditing: false } })).toBe(state)
  expect(updateWorkspace(state, { session: { sidebarTreeMode: 'documents' } })).toBe(state)
  expect(updateWorkspaceDraft(state, { source: editorState.source })).toBe(state)
  const ready = updateWorkspace(state, { preview: { componentPreviewRequirement: false } })
  expect(ready.preview.componentPreviewRequirement).toBe(false)
  expect(updateWorkspace(ready, { preview: { componentPreviewRequirement: false } })).toBe(ready)
})

test('更新草稿只复制所在分支，其余分支保持引用不变', () => {
  const state = createState()
  Object.freeze(state)
  Object.freeze(state.session)
  Object.freeze(state.session.activeDraft)
  const edited = updateWorkspaceDraft(state, { source: '# 已更新' })
  expect(edited.session.activeDraft.source).toBe('# 已更新')
  expect(edited.domain).toBe(state.domain)
  expect(edited.preview).toBe(state.preview)
  expect(edited.persistence).toBe(state.persistence)
  expect(edited.session.openTabs).toBe(state.session.openTabs)
  expect(state.session.activeDraft.source).toBe('# 新建文档')

  const browsing = updateWorkspace(state, { session: { sidebarTreeMode: 'components' } })
  expect(browsing.session.activeDraft).toBe(state.session.activeDraft)
  expect(browsing.session.openTabs).toBe(state.session.openTabs)
  expect(browsing.domain).toBe(state.domain)
})

test('session 或 domain 分支无变化时复用原对象', () => {
  const state = createState()
  const committed = updateWorkspace(state, {
    domain: { ...state.domain },
    session: { openTabs: state.session.openTabs }
  })
  expect(committed).toBe(state)
})
