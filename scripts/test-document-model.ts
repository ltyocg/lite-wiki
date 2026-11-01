import { type Resource, ResourceStore } from '@lite-wiki/core'
import type { LiteWikiUserComponentEntity } from '@lite-wiki/wiki-domain/helpers'
import {
  assertUniqueContentPaths,
  assertWikiEntityId,
  buildDocumentCanonicalPathMap,
  commitDocumentWorkspaceMutation,
  componentsBundleId,
  createComponentPath,
  createInitialComponentSource,
  createWikiEntityId,
  deleteDocumentFromWorkspace,
  documentsBundleId,
  getComponentExportName,
  type LiteWikiDocument,
  type LiteWikiUserStyleEntity,
  readWorkspaceResources,
  syncWorkspaceResources
} from '@lite-wiki/wiki-domain/helpers'
import assert from 'node:assert/strict'
import { workspaceReducer } from '../plugins/workspace-ui/src/workspace-reducer.ts'
import { createWorkspaceState } from '../plugins/workspace-ui/src/workspace-state.ts'

const rootId = '3f1a2b4c-5d6e-4f7a-8b9c-0d1e2f3a4b5c'
const childId = '7c8d9e0f-1a2b-4c3d-8e9f-0a1b2c3d4e5f'
const grandchildId = 'b4c5d6e7-8f9a-4b0c-1d2e-3f4a5b6c7d8e'
const componentId = 'c9d0e1f2-3a4b-4c5d-6e7f-8a9b0c1d2e3f'
const styleId = 'd5e6f7a8-9b0c-4d1e-2f3a-4b5c6d7e8f9a'

assertWikiEntityId(createWikiEntityId())
assert.throws(() => assertWikiEntityId('doc_abc123'), /id 无效/)

assert.equal(createComponentPath('a/b/C.tsx'), 'a/b/C.tsx')
assert.throws(() => createComponentPath('a/B.tsx/c.tsx'), /父段不能是文件/)
assert.throws(() => createComponentPath('a//B.tsx'), /空路径段/)
assert.throws(() => assertUniqueContentPaths(['A.tsx', 'B.tsx', 'A.tsx']), /重复的内容路径/)
assertUniqueContentPaths(['A.tsx', 'B.tsx', 'styles/A.module.css'])

const previousDocuments: LiteWikiDocument[] = [
  createDocument({
    id: rootId,
    slug: '旧首页',
    canonicalPath: '旧首页',
    parentId: null,
    title: '旧首页'
  }),
  createDocument({
    id: childId,
    slug: '子页',
    canonicalPath: '旧首页/子页',
    parentId: rootId,
    title: '子页'
  }),
  createDocument({
    id: grandchildId,
    slug: '更深一层',
    canonicalPath: '旧首页/子页/更深一层',
    parentId: childId,
    title: '更深一层'
  })
]

const referenceComponent = createComponent('[子页](<旧首页/子页>)')

const initialComponentSource = createInitialComponentSource('UserComponent')
assert.match(initialComponentSource, /export default function UserComponent\(\)/)
assert.match(initialComponentSource, /<div \/>/)
assert.doesNotMatch(initialComponentSource, /<div><\/button>/)
assert.throws(() => getComponentExportName('123 button'), /非法函数名/)
assert.throws(() => getComponentExportName('新建组件'), /非法函数名/)
assert.throws(() => getComponentExportName('default'), /非法函数名/)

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
assert.deepEqual(startedWorkspace.session.openTabs, ['新建文档'])
assert.equal(startedWorkspace.session.navigatorState.isEditing, true)
const editedWorkspace = workspaceReducer(startedWorkspace, {
  patch: { source: '# 已修改' },
  type: 'editor/update'
})
assert.equal(editedWorkspace.session.drafts.active.source, '# 已修改')
const committedWorkspace = workspaceReducer(editedWorkspace, {
  activeEntityPath: '新建文档',
  documents: [],
  editorState: { ...reducerEditorState, mode: 'edit' },
  openTabs: ['新建文档'],
  type: 'entity/commit',
  userComponents: [],
  userStyles: []
})
assert.equal(committedWorkspace.session.navigatorState.isEditing, false)
const savedWorkspace = workspaceReducer(committedWorkspace, {
  signature: 'saved',
  type: 'persistence/saved'
})
assert.equal(savedWorkspace.persistence.savedPageSignature, 'saved')

const renamedDocuments = previousDocuments.map((document) =>
  document.id === rootId
    ? { ...document, slug: '新首页', title: '新首页' }
    : document.id === childId
      ? { ...document, source: '[返回](旧首页#顶部)' }
      : document
)
const boundaryReferenceComponent = createComponent(
  ['[精确](旧首页/子页#章节)', '[带空格](<旧首页/子页>)', 'not旧首页/子页', '旧首页/子页-extra', '旧首页/子页'].join(
    '\n'
  ),
  '<旧首页/子页>'
)
const renamedWorkspace = commitDocumentWorkspaceMutation({
  nextDocuments: renamedDocuments,
  previousDocuments,
  updatedAt: '2026-10-14T00:00:00.000Z',
  userComponents: [referenceComponent, boundaryReferenceComponent]
})

assert.deepEqual(
  renamedWorkspace.documents.map((document) => document.canonicalPath),
  ['新首页', '新首页/子页', '新首页/子页/更深一层']
)
assert.equal(renamedWorkspace.documents[1]?.updatedAt, '2026-10-14T00:00:00.000Z')
assert.equal(renamedWorkspace.userComponents[0]?.source, '[子页](<新首页/子页>)')
assert.equal(renamedWorkspace.documents[1]?.source, '[返回](新首页#顶部)')
assert.equal(
  renamedWorkspace.userComponents[1]?.source,
  ['[精确](新首页/子页#章节)', '[带空格](<新首页/子页>)', 'not旧首页/子页', '旧首页/子页-extra', '新首页/子页'].join(
    '\n'
  )
)
assert.equal(renamedWorkspace.userComponents[1]?.previewSource, '<新首页/子页>')

const spacedPreviousDocuments = previousDocuments.map((document) => {
  if (document.id === rootId) return { ...document, canonicalPath: '旧 首页', slug: '旧 首页' }
  if (document.id === childId) return { ...document, canonicalPath: '旧 首页/子页' }
  return { ...document, canonicalPath: '旧 首页/子页/更深一层' }
})
const spacedNextDocuments = spacedPreviousDocuments.map((document) =>
  document.id === rootId ? { ...document, slug: '新 首页', title: '新 首页' } : document
)
const encodedReferenceComponent = createComponent('<旧 首页/子页>', '<旧 首页/子页>')
const spacedRenameWorkspace = commitDocumentWorkspaceMutation({
  nextDocuments: spacedNextDocuments,
  previousDocuments: spacedPreviousDocuments,
  updatedAt: '2026-10-12T00:00:00.000Z',
  userComponents: [encodedReferenceComponent]
})
assert.equal(spacedRenameWorkspace.userComponents[0]?.source, '<新 首页/子页>')
assert.equal(spacedRenameWorkspace.userComponents[0]?.previewSource, '<新 首页/子页>')

const movedDocuments = previousDocuments.map((document) =>
  document.id === childId ? { ...document, parentId: null } : document
)
const movedWorkspace = commitDocumentWorkspaceMutation({
  nextDocuments: movedDocuments,
  previousDocuments,
  updatedAt: '2026-10-12T00:00:00.000Z',
  userComponents: [referenceComponent]
})

assert.deepEqual(
  movedWorkspace.documents.map((document) => document.canonicalPath),
  ['旧首页', '子页', '子页/更深一层']
)
assert.equal(movedWorkspace.userComponents[0]?.source, '[子页](<子页>)')

assert.throws(
  () =>
    commitDocumentWorkspaceMutation({
      nextDocuments: previousDocuments.map((document) =>
        document.id === rootId ? { ...document, parentId: grandchildId } : document
      ),
      previousDocuments,
      updatedAt: '2026-10-12T00:00:00.000Z',
      userComponents: []
    }),
  /父级关系存在循环/
)

assert.throws(() => deleteDocumentFromWorkspace(previousDocuments, rootId), /请先处理它的子文档/)
assert.equal(deleteDocumentFromWorkspace(previousDocuments, grandchildId).length, 2)

assert.throws(
  () =>
    buildDocumentCanonicalPathMap([
      { id: rootId, slug: '首页', parentId: null },
      { id: childId, slug: '首页', parentId: null }
    ]),
  /重复的文档路径/
)

const resourceStore = new ResourceStore([])
const styleEntity: LiteWikiUserStyleEntity = {
  contentType: 'text/css',
  createdAt: '2026-10-12T00:00:00.000Z',
  id: styleId,
  kind: 'style',
  path: 'styles/theme.module.css',
  source: '.title { color: red; }',
  title: 'styles/theme.module.css',
  updatedAt: '2026-10-12T00:00:00.000Z'
}
syncWorkspaceResources(resourceStore, {
  documents: previousDocuments,
  userComponents: [referenceComponent],
  userStyles: [styleEntity]
})
assert.deepEqual(
  resourceStore.getBundle(documentsBundleId)?.entries.map((entry) => entry.id),
  [rootId, childId, grandchildId]
)
assert.deepEqual(
  resourceStore.getBundle(componentsBundleId)?.entries.map((entry) => entry.id),
  [componentId, styleId]
)
assert.equal(resourceStore.getResource(componentId)?.fields.title, 'Button.tsx')
assert.equal(resourceStore.getResource(styleId)?.fields.title, 'styles/theme.module.css')

const persistedResources = readWorkspaceResources(resourceStore)
const persistedComponent = persistedResources
  .map((record) => (record.fields.resourceType === 'component' ? record : null))
  .find(Boolean) as Resource
assert.equal(persistedComponent.id, componentId)

const updatedDocuments = previousDocuments.map((document) =>
  document.id === rootId ? { ...document, source: '# 已更新', updatedAt: '2026-10-15T00:00:00.000Z' } : document
)
syncWorkspaceResources(resourceStore, {
  documents: updatedDocuments,
  userComponents: [referenceComponent],
  userStyles: [styleEntity]
})
assert.equal(resourceStore.getResource(rootId)?.createdAt, '2026-10-12T00:00:00.000Z')
assert.equal(resourceStore.getResource(rootId)?.content.data, '# 已更新')

syncWorkspaceResources(resourceStore, {
  documents: updatedDocuments.filter((document) => document.id !== rootId),
  userComponents: [referenceComponent],
  userStyles: []
})
assert.equal(resourceStore.getResource(rootId), null)
assert.deepEqual(
  resourceStore.getBundle(documentsBundleId)?.entries.map((entry) => entry.id),
  [childId, grandchildId]
)
assert.deepEqual(
  resourceStore.getBundle(componentsBundleId)?.entries.map((entry) => entry.id),
  [componentId]
)

console.log('文档身份、路径、父子关系和内容 Bundle 存取模型测试通过。')

function createDocument(options: {
  canonicalPath: string
  id: string
  parentId: string | null
  slug: string
  title: string
}): LiteWikiDocument {
  return {
    canonicalPath: options.canonicalPath,
    contentType: 'text/markdown',
    createdAt: '2026-10-12T00:00:00.000Z',
    id: options.id,
    kind: 'document',
    parentId: options.parentId,
    slug: options.slug,
    source: '',
    title: options.title,
    updatedAt: '2026-10-12T00:00:00.000Z'
  }
}

function createComponent(source: string, previewSource = ''): LiteWikiUserComponentEntity {
  return {
    contentType: 'text/tsx',
    createdAt: '2026-10-12T00:00:00.000Z',
    id: componentId,
    kind: 'component',
    path: createComponentPath('Button.tsx'),
    previewSource,
    source,
    title: 'Button.tsx',
    updatedAt: '2026-10-12T00:00:00.000Z'
  }
}
