import { buildDocumentCanonicalPathMap } from '@lite-wiki/document-organization/document-model.ts'
import {
  commitDocumentWorkspaceMutation,
  deleteDocumentFromWorkspace,
} from '@lite-wiki/document-organization/document-workspace.ts'
import type { LiteWikiDocument, LiteWikiUserComponentEntity } from '@lite-wiki/document-organization/types.ts'
import { createInitialComponentSource, getComponentExportName } from '@lite-wiki/wiki-domain/component-template.ts'
import { createComponentPath } from '@lite-wiki/wiki-domain/wiki-paths.ts'
import { workspaceReducer } from '@lite-wiki/workspace-ui/workspace-reducer.ts'
import { createWorkspaceState } from '@lite-wiki/workspace-ui/workspace-state.ts'
import assert from 'node:assert/strict'
import {
  createTextResourceRecord,
  MemoryResourceStore,
} from '../packages/core/src/platform/resources/resource-store.ts'

const previousDocuments: LiteWikiDocument[] = [
  createDocument({
    id: 'doc_root',
    slug: '旧首页',
    canonicalPath: '旧首页',
    parentId: null,
    title: '旧首页',
  }),
  createDocument({
    id: 'doc_child',
    slug: '子页',
    canonicalPath: '旧首页/子页',
    parentId: 'doc_root',
    title: '子页',
  }),
  createDocument({
    id: 'doc_grandchild',
    slug: '更深一层',
    canonicalPath: '旧首页/子页/更深一层',
    parentId: 'doc_child',
    title: '更深一层',
  }),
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
  id: 'doc_reducer',
  kind: 'document' as const,
  mode: 'new' as const,
  originalPath: null,
  parent: null,
  path: '新建文档',
  previewSource: '',
  source: '# 新建文档',
  title: '新建文档',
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
  userStyles: [],
})
const startedWorkspace = workspaceReducer(reducerInitialState, {
  activeEntityPath: reducerEditorState.path,
  editorState: reducerEditorState,
  sidebarTreeMode: 'documents',
  type: 'session/start-new',
})
assert.deepEqual(startedWorkspace.session.openTabs, ['新建文档'])
assert.equal(startedWorkspace.session.navigatorState.isEditing, true)
assert.equal(startedWorkspace.persistence.saveStatus, 'dirty')
const editedWorkspace = workspaceReducer(startedWorkspace, {
  patch: { source: '# 已修改' },
  type: 'editor/update',
})
assert.equal(editedWorkspace.session.drafts.active.source, '# 已修改')
const committedWorkspace = workspaceReducer(editedWorkspace, {
  activeEntityPath: '新建文档',
  documents: [],
  editorState: { ...reducerEditorState, mode: 'edit' },
  openTabs: ['新建文档'],
  type: 'entity/commit',
  userComponents: [],
  userStyles: [],
})
assert.equal(committedWorkspace.domain.revision, 1)
assert.equal(committedWorkspace.session.navigatorState.isEditing, false)
const savedWorkspace = workspaceReducer(committedWorkspace, {
  signature: 'saved',
  type: 'persistence/saved',
})
assert.equal(savedWorkspace.persistence.savedPageSignature, 'saved')
assert.equal(savedWorkspace.persistence.saveStatus, 'clean')

const resourceEvents: string[] = []
const resourceStore = new MemoryResourceStore([
  createTextResourceRecord('$:/platform/readonly.js', 'system', 'application/javascript', {
    origin: { kind: 'core', id: '@lite-wiki/core' },
    persistence: 'seed',
  }),
  createTextResourceRecord('Button.tsx', '旧组件', 'text/tsx', {
    fields: { resourceType: 'component' },
    origin: { kind: 'user' },
    persistence: 'document',
  }),
])
resourceStore.subscribe({ prefix: 'Button' }, (event) => {
  resourceEvents.push(String(event.changes.length))
})

assert.equal(resourceStore.read('Button.tsx')?.content.kind, 'text')
resourceStore.write('Button.tsx', {
  content: { kind: 'text', mimeType: 'text/tsx', text: '新组件' },
  fields: { resourceType: 'component' },
})
assert.equal(resourceStore.read('Button.tsx')?.content.kind, 'text')
assert.equal(resourceStore.stat('Button.tsx')?.overridden, false)
assert.ok(resourceEvents.length > 0)

resourceStore.delete('Button.tsx')
assert.equal(resourceStore.read('Button.tsx'), null)
assert.throws(() => resourceStore.delete('$:/platform/readonly.js'), /基线资源不可直接删除/)

const renamedDocuments = previousDocuments.map((document) =>
  document.id === 'doc_root'
    ? { ...document, slug: '新首页', title: '新首页' }
    : document.id === 'doc_child'
      ? { ...document, source: '[返回](旧首页#顶部)' }
      : document,
)
const boundaryReferenceComponent = createComponent(
  [
    '[精确](旧首页/子页#章节)',
    '[带空格](<旧首页/子页>)',
    'not旧首页/子页',
    '旧首页/子页-extra',
    '旧首页/子页',
  ].join('\n'),
  '<旧首页/子页>',
)
const renamedWorkspace = commitDocumentWorkspaceMutation({
  nextDocuments: renamedDocuments,
  previousDocuments,
  updatedAt: '2026-10-12T00:00:00.000Z',
  userComponents: [referenceComponent, boundaryReferenceComponent],
})

assert.deepEqual(
  renamedWorkspace.documents.map((document) => document.canonicalPath),
  ['新首页', '新首页/子页', '新首页/子页/更深一层'],
)
assert.equal(renamedWorkspace.userComponents[0]?.source, '[子页](<新首页/子页>)')
assert.equal(renamedWorkspace.documents[1]?.source, '[返回](新首页#顶部)')
assert.equal(
  renamedWorkspace.userComponents[1]?.source,
  [
    '[精确](新首页/子页#章节)',
    '[带空格](<新首页/子页>)',
    'not旧首页/子页',
    '旧首页/子页-extra',
    '新首页/子页',
  ].join('\n'),
)
assert.equal(renamedWorkspace.userComponents[1]?.previewSource, '<新首页/子页>')

const spacedPreviousDocuments = previousDocuments.map((document) => {
  if (document.id === 'doc_root') return { ...document, canonicalPath: '旧 首页', slug: '旧 首页' }
  if (document.id === 'doc_child') return { ...document, canonicalPath: '旧 首页/子页' }
  return { ...document, canonicalPath: '旧 首页/子页/更深一层' }
})
const spacedNextDocuments = spacedPreviousDocuments.map((document) =>
  document.id === 'doc_root' ? { ...document, slug: '新 首页', title: '新 首页' } : document,
)
const encodedReferenceComponent = createComponent(
  '<旧 首页/子页>',
  '<旧 首页/子页>',
)
const spacedRenameWorkspace = commitDocumentWorkspaceMutation({
  nextDocuments: spacedNextDocuments,
  previousDocuments: spacedPreviousDocuments,
  updatedAt: '2026-10-12T00:00:00.000Z',
  userComponents: [encodedReferenceComponent],
})
assert.equal(
  spacedRenameWorkspace.userComponents[0]?.source,
  '<新 首页/子页>',
)
assert.equal(spacedRenameWorkspace.userComponents[0]?.previewSource, '<新 首页/子页>')

const movedDocuments = previousDocuments.map((document) =>
  document.id === 'doc_child' ? { ...document, parentId: null } : document,
)
const movedWorkspace = commitDocumentWorkspaceMutation({
  nextDocuments: movedDocuments,
  previousDocuments,
  updatedAt: '2026-10-12T00:00:00.000Z',
  userComponents: [referenceComponent],
})

assert.deepEqual(
  movedWorkspace.documents.map((document) => document.canonicalPath),
  ['旧首页', '子页', '子页/更深一层'],
)
assert.equal(movedWorkspace.userComponents[0]?.source, '[子页](<子页>)')

assert.throws(
  () =>
    commitDocumentWorkspaceMutation({
      nextDocuments: previousDocuments.map((document) =>
        document.id === 'doc_root' ? { ...document, parentId: 'doc_grandchild' } : document,
      ),
      previousDocuments,
      updatedAt: '2026-10-12T00:00:00.000Z',
      userComponents: [],
    }),
  /父级关系存在循环/,
)

assert.throws(() => deleteDocumentFromWorkspace(previousDocuments, 'doc_root'), /请先处理它的子文档/)
assert.equal(deleteDocumentFromWorkspace(previousDocuments, 'doc_grandchild').length, 2)

assert.throws(
  () =>
    buildDocumentCanonicalPathMap([
      { id: 'doc_root', slug: '首页', parentId: null },
      { id: 'doc_other', slug: '首页', parentId: null },
    ]),
  /重复的文档路径/,
)

console.log('文档身份、路径和父子关系模型测试通过。')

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
    updatedAt: '2026-10-12T00:00:00.000Z',
  }
}

function createComponent(source: string, previewSource = ''): LiteWikiUserComponentEntity {
  return {
    contentType: 'text/tsx',
    createdAt: '2026-10-12T00:00:00.000Z',
    id: 'Button.tsx',
    kind: 'component',
    parent: null,
    path: createComponentPath('Button.tsx'),
    previewSource,
    source,
    title: 'Button',
    updatedAt: '2026-10-12T00:00:00.000Z',
  }
}
