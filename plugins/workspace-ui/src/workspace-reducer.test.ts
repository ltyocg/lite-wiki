import { createWikiEntityId } from '@lite-wiki/wiki-domain/helpers'
import { expect, test } from 'vitest'
import { workspaceReducer } from './workspace-reducer.ts'
import { createWorkspaceState } from './workspace-state.ts'

test('Workspace 会话状态与编辑器 reducer', () => {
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
