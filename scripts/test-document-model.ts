import assert from 'node:assert/strict'
import {
  CompositeResourceStore,
  createTextResourceRecord,
  DraftOverlayResourceStore,
  MemoryResourceStore,
} from '../src/platform/resources/resource-store.ts'
import { createInitialComponentSource, getComponentExportName } from '../src/plugins/wiki-domain/component-template.ts'
import { buildDocumentCanonicalPathMap } from '../src/plugins/wiki-domain/document-model.ts'
import {
  commitDocumentWorkspaceMutation,
  deleteDocumentFromWorkspace,
} from '../src/plugins/wiki-domain/document-workspace.ts'
import type { LiteWikiDocument, LiteWikiUserComponentEntity } from '../src/plugins/wiki-domain/types.ts'
import { workspaceReducer } from '../src/plugins/workspace-ui/workspace-reducer.ts'
import { createWorkspaceState } from '../src/plugins/workspace-ui/workspace-state.ts'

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

const referenceComponent = createComponent('[子页](<lw://resource/旧首页/子页>)')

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
const resourceStore = new CompositeResourceStore({
  drafts: new DraftOverlayResourceStore(),
  runtime: new MemoryResourceStore('runtime'),
  system: new MemoryResourceStore(
    'system',
    [createTextResourceRecord('lw://system/platform/readonly.js', 'system', 'application/javascript')],
    true,
  ),
  vendor: new MemoryResourceStore('vendor'),
  workspace: new MemoryResourceStore('workspace', [
    createTextResourceRecord('lw://resource/Button.tsx', '旧组件', 'text/tsx'),
  ]),
})
resourceStore.subscribe({ prefix: 'lw://resource/' }, (event) => {
  resourceEvents.push(`${event.layer}:${event.changes.length}`)
})

assert.equal(resourceStore.read('lw://resource/Button.tsx')?.kind, 'text')
assert.equal(resourceStore.resolve('lw://resource/Button.tsx')?.layer, 'workspace')
await resourceStore.transaction((transaction) => {
  transaction.write('lw://resource/Button.tsx', { kind: 'text', mimeType: 'text/tsx', text: '新组件' })
})
assert.equal(resourceStore.read('lw://resource/Button.tsx')?.kind, 'text')
assert.equal(resourceStore.resolve('lw://resource/Button.tsx')?.layer, 'drafts')
assert.equal(resourceStore.stat('lw://resource/Button.tsx')?.readonly, false)
await resourceStore.commitDrafts()
assert.equal(resourceStore.resolve('lw://resource/Button.tsx')?.layer, 'workspace')
assert.equal(resourceStore.read('lw://resource/Button.tsx')?.kind, 'text')
assert.ok(resourceEvents.length > 0)

await resourceStore.transaction((transaction) => {
  transaction.delete('lw://resource/Button.tsx')
})
assert.equal(resourceStore.read('lw://resource/Button.tsx'), null)
resourceStore.discardDrafts()
assert.equal(resourceStore.read('lw://resource/Button.tsx')?.kind, 'text')
await assert.rejects(
  resourceStore.getLayer('system').transaction((transaction) => {
    transaction.write('lw://system/platform/readonly.js', { kind: 'text', mimeType: 'text/javascript', text: '禁止' })
  }),
  /只读/,
)

const renamedDocuments = previousDocuments.map((document) =>
  document.id === 'doc_root'
    ? { ...document, slug: '新首页', title: '新首页' }
    : document.id === 'doc_child'
      ? { ...document, source: '[返回](lw://resource/旧首页#顶部)' }
      : document,
)
const boundaryReferenceComponent = createComponent(
  [
    '[精确](lw://resource/旧首页/子页#章节)',
    '[带空格](<lw://resource/旧首页/子页>)',
    'notlw://resource/旧首页/子页',
    'lw://resource/旧首页/子页-extra',
    'lw://resource/旧首页/子页',
  ].join('\n'),
  '<lw://resource/旧首页/子页>',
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
assert.equal(renamedWorkspace.userComponents[0]?.source, '[子页](<lw://resource/新首页/子页>)')
assert.equal(renamedWorkspace.documents[1]?.source, '[返回](lw://resource/新首页#顶部)')
assert.equal(
  renamedWorkspace.userComponents[1]?.source,
  [
    '[精确](lw://resource/新首页/子页#章节)',
    '[带空格](<lw://resource/新首页/子页>)',
    'notlw://resource/旧首页/子页',
    'lw://resource/旧首页/子页-extra',
    'lw://resource/新首页/子页',
  ].join('\n'),
)
assert.equal(renamedWorkspace.userComponents[1]?.previewSource, '<lw://resource/新首页/子页>')

const spacedPreviousDocuments = previousDocuments.map((document) => {
  if (document.id === 'doc_root') return { ...document, canonicalPath: '旧 首页', slug: '旧 首页' }
  if (document.id === 'doc_child') return { ...document, canonicalPath: '旧 首页/子页' }
  return { ...document, canonicalPath: '旧 首页/子页/更深一层' }
})
const spacedNextDocuments = spacedPreviousDocuments.map((document) =>
  document.id === 'doc_root' ? { ...document, slug: '新 首页', title: '新 首页' } : document,
)
const encodedReferenceComponent = createComponent(
  '<lw://resource/%E6%97%A7%20%E9%A6%96%E9%A1%B5/子页>',
  '<lw://resource/旧 首页/子页>',
)
const spacedRenameWorkspace = commitDocumentWorkspaceMutation({
  nextDocuments: spacedNextDocuments,
  previousDocuments: spacedPreviousDocuments,
  updatedAt: '2026-10-12T00:00:00.000Z',
  userComponents: [encodedReferenceComponent],
})
assert.equal(
  spacedRenameWorkspace.userComponents[0]?.source,
  '<lw://resource/%E6%96%B0%20%E9%A6%96%E9%A1%B5/%E5%AD%90%E9%A1%B5>',
)
assert.equal(spacedRenameWorkspace.userComponents[0]?.previewSource, '<lw://resource/新 首页/子页>')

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
assert.equal(movedWorkspace.userComponents[0]?.source, '[子页](<lw://resource/子页>)')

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
    path: 'lw://resource/Button.tsx',
    previewSource,
    source,
    title: 'Button',
    updatedAt: '2026-10-12T00:00:00.000Z',
  }
}
