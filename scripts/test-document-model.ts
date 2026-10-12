import assert from 'node:assert/strict'
import {buildDocumentCanonicalPathMap} from '../src/features/wiki/lib/document-model.ts'
import {commitDocumentWorkspaceMutation, deleteDocumentFromWorkspace} from '../src/features/wiki/lib/document-workspace.ts'
import type {LiteWikiDocument, LiteWikiUserComponentEntity} from '../src/features/wiki/types.ts'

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

const referenceComponent = createComponent('[子页](<lw://document/旧首页/子页>)')

const renamedDocuments = previousDocuments.map((document) =>
  document.id === 'doc_root' ? { ...document, slug: '新首页', title: '新首页' } : document,
)
const renamedWorkspace = commitDocumentWorkspaceMutation({
  nextDocuments: renamedDocuments,
  previousDocuments,
  updatedAt: '2026-10-12T00:00:00.000Z',
  userComponents: [referenceComponent],
})

assert.deepEqual(
  renamedWorkspace.documents.map((document) => document.canonicalPath),
  ['新首页', '新首页/子页', '新首页/子页/更深一层'],
)
assert.equal(renamedWorkspace.userComponents[0]?.source, '[子页](<lw://document/新首页/子页>)')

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
assert.equal(movedWorkspace.userComponents[0]?.source, '[子页](<lw://document/子页>)')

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

function createComponent(source: string): LiteWikiUserComponentEntity {
  return {
    contentType: 'text/tsx',
    createdAt: '2026-10-12T00:00:00.000Z',
    id: 'Button.tsx',
    kind: 'component',
    parent: null,
    path: 'lw://component/Button.tsx',
    previewSource: '',
    source,
    title: 'Button',
    updatedAt: '2026-10-12T00:00:00.000Z',
  }
}
