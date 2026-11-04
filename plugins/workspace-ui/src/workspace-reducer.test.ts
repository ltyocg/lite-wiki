import { createWikiEntityId } from '@lite-wiki/wiki-domain/helpers'
import { expect, test } from 'vitest'
import { workspaceReducer } from './workspace-reducer.ts'
import { createWorkspaceState } from './workspace-state.ts'

const reducerEditorState = {
  contentType: 'text/mdx' as const,
  id: createWikiEntityId(),
  kind: 'document' as const,
  mode: 'new' as const,
  originalPath: null,
  parent: null,
  path: '新建文档',
  previewSource: '',
  source: '# 新建文档',
  title: '新建文档'
}

test('Workspace 会话状态与编辑器 reducer', () => {
  const reducerInitialState = createWorkspaceState({
    activeEntityPath: null,
    documents: [],
    editorState: reducerEditorState,
    isEditing: true,
    openTabs: [],
    savedPageSignature: 'initial',
    sidebarTreeMode: 'documents',
    userComponents: [],
    userStyles: []
  })
  const startedWorkspace = workspaceReducer(reducerInitialState, {
    activeEntityPath: reducerEditorState.path,
    editorState: reducerEditorState,
    sidebarTreeMode: 'documents',
    type: 'session/start-new'
  })
  expect(startedWorkspace.session.openTabs).toStrictEqual(['新建文档'])
  expect(startedWorkspace.session.navigatorState.isEditing).toBe(true)
  const editedWorkspace = workspaceReducer(startedWorkspace, {
    patch: { source: '# 已修改' },
    type: 'editor/update'
  })
  expect(editedWorkspace.session.drafts.active.source).toBe('# 已修改')
  const committedWorkspace = workspaceReducer(editedWorkspace, {
    activeEntityPath: '新建文档',
    documents: [],
    editorState: { ...reducerEditorState, mode: 'edit' },
    openTabs: ['新建文档'],
    type: 'entity/commit',
    userComponents: [],
    userStyles: []
  })
  expect(committedWorkspace.session.navigatorState.isEditing).toBe(false)
  const savedWorkspace = workspaceReducer(committedWorkspace, {
    signature: 'saved',
    type: 'persistence/saved'
  })
  expect(savedWorkspace.persistence.savedPageSignature).toBe('saved')
})

test('标签页按打开顺序排列,激活已打开的条目不改变顺序', () => {
  const baseState = createWorkspaceState({
    activeEntityPath: 'a',
    documents: [],
    editorState: reducerEditorState,
    isEditing: false,
    openTabs: ['a', 'b', 'c'],
    savedPageSignature: 'initial',
    sidebarTreeMode: 'documents',
    userComponents: [],
    userStyles: []
  })

  const reopened = workspaceReducer(baseState, {
    activeEntityPath: 'c',
    editorState: { ...reducerEditorState, path: 'c' },
    sidebarTreeMode: 'documents',
    type: 'session/open-existing'
  })
  expect(reopened.session.activeEntityPath).toBe('c')
  expect(reopened.session.openTabs).toStrictEqual(['a', 'b', 'c'])

  const openedNew = workspaceReducer(reopened, {
    activeEntityPath: 'd',
    editorState: { ...reducerEditorState, path: 'd' },
    sidebarTreeMode: 'documents',
    type: 'session/open-existing'
  })
  expect(openedNew.session.openTabs).toStrictEqual(['a', 'b', 'c', 'd'])

  const startedNew = workspaceReducer(openedNew, {
    activeEntityPath: reducerEditorState.path,
    editorState: reducerEditorState,
    sidebarTreeMode: 'documents',
    type: 'session/start-new'
  })
  expect(startedNew.session.openTabs).toStrictEqual(['a', 'b', 'c', 'd', '新建文档'])
})

test('回写相同的预览需求、保存签名和编辑状态不创建新工作区', () => {
  const state = createWorkspaceState({
    activeEntityPath: reducerEditorState.path,
    documents: [],
    userComponents: [],
    userStyles: [],
    editorState: reducerEditorState,
    isEditing: false,
    openTabs: [reducerEditorState.path],
    savedPageSignature: 'saved',
    sidebarTreeMode: 'documents'
  })
  expect(workspaceReducer(state, { type: 'preview/set-component-requirement', value: null })).toBe(state)
  expect(workspaceReducer(state, { type: 'persistence/saved', signature: 'saved' })).toBe(state)
  expect(workspaceReducer(state, { type: 'session/set-editing', value: false })).toBe(state)
  expect(workspaceReducer(state, { type: 'session/set-sidebar-mode', value: 'documents' })).toBe(state)
  expect(workspaceReducer(state, { type: 'editor/update', patch: { source: reducerEditorState.source } })).toBe(state)
  const ready = workspaceReducer(state, { type: 'preview/set-component-requirement', value: false })
  expect(ready.preview.componentPreviewRequirement).toBe(false)
  expect(workspaceReducer(ready, { type: 'preview/set-component-requirement', value: false })).toBe(ready)
})

test('更新草稿和导航只复制所在分支，提交内容保留没有变化的分支', () => {
  const state = createWorkspaceState({
    activeEntityPath: reducerEditorState.path,
    documents: [],
    userComponents: [],
    userStyles: [],
    editorState: reducerEditorState,
    isEditing: false,
    openTabs: [reducerEditorState.path],
    savedPageSignature: 'saved',
    sidebarTreeMode: 'documents'
  })
  Object.freeze(state)
  Object.freeze(state.session)
  Object.freeze(state.session.drafts)
  Object.freeze(state.session.drafts.active)
  Object.freeze(state.session.navigatorState)
  const edited = workspaceReducer(state, { type: 'editor/update', patch: { source: '# 已更新' } })
  expect(edited.session.drafts.active.source).toBe('# 已更新')
  expect(edited.domain).toBe(state.domain)
  expect(edited.preview).toBe(state.preview)
  expect(edited.persistence).toBe(state.persistence)
  expect(edited.session.navigatorState).toBe(state.session.navigatorState)
  expect(edited.session.openTabs).toBe(state.session.openTabs)

  const browsing = workspaceReducer(state, { type: 'session/set-sidebar-mode', value: 'components' })
  expect(browsing.session.drafts).toBe(state.session.drafts)
  expect(browsing.session.openTabs).toBe(state.session.openTabs)
  expect(browsing.domain).toBe(state.domain)

  const committed = workspaceReducer(state, {
    type: 'entity/commit',
    ...state.domain,
    activeEntityPath: reducerEditorState.path,
    editorState: reducerEditorState,
    openTabs: state.session.openTabs
  })
  expect(committed).toBe(state)
  expect(state.session.drafts.active.source).toBe(reducerEditorState.source)
})
