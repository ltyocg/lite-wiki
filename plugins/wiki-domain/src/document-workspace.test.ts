import { ResourceStore } from '@lite-wiki/core'
import { compareDocumentOrder, readWorkspaceDocuments, syncWorkspaceResources } from '@lite-wiki/wiki-domain/helpers'
import { expect, test } from 'vitest'
import {
  commitDocumentWorkspaceMutation,
  insertDocumentInOrder,
  moveDocumentInWorkspace
} from './document-workspace.ts'
import type { LiteWikiDocument, LiteWikiUserComponentEntity } from './local-store.ts'

const timestamp = '2026-01-01T00:00:00.000Z'

function document(id: string, title: string, parentId: string | null = null): LiteWikiDocument {
  return {
    id,
    title,
    slug: title,
    canonicalPath: parentId ? `首页/${title}` : title,
    parentId,
    kind: 'document',
    contentType: 'text/markdown',
    source: `# ${title}`,
    createdAt: timestamp,
    updatedAt: timestamp
  }
}

test('提交没有变化的文档集合时复用原实体与集合', () => {
  const documents = [document('root', '首页'), document('child', '子页', 'root')]
  const userComponents: LiteWikiUserComponentEntity[] = []
  const result = commitDocumentWorkspaceMutation({
    nextDocuments: documents,
    previousDocuments: documents,
    userComponents,
    updatedAt: '2026-01-02T00:00:00.000Z'
  })
  expect(result.documents).toBe(documents)
  expect(result.userComponents).toBe(userComponents)
  expect(result.pathChanges.size).toBe(0)
})

test('重命名父文档更新后代路径与引用，保留无关文档和组件的引用', () => {
  const documents = [document('root', '首页'), document('child', '子页', 'root'), document('other', '帮助')]
  const userComponents: LiteWikiUserComponentEntity[] = [
    {
      id: 'component',
      kind: 'component',
      contentType: 'text/tsx',
      path: 'Other.tsx',
      title: 'Other.tsx',
      source: 'export default function Other() { return null }',
      previewSource: '',
      createdAt: timestamp,
      updatedAt: timestamp
    }
  ]
  documents.forEach(Object.freeze)
  const renamed = { ...documents[0], title: '新首页', slug: '新首页' }
  const child = { ...documents[1], source: '[返回](首页)' }
  const result = commitDocumentWorkspaceMutation({
    nextDocuments: [renamed, child, documents[2]],
    previousDocuments: documents,
    userComponents,
    updatedAt: '2026-01-02T00:00:00.000Z'
  })
  expect(result.documents[0].canonicalPath).toBe('新首页')
  expect(result.documents[1].canonicalPath).toBe('新首页/子页')
  expect(result.documents[1].source).toBe('[返回](新首页)')
  expect(result.documents[1].updatedAt).toBe('2026-01-02T00:00:00.000Z')
  expect(result.documents[2]).toBe(documents[2])
  expect(result.userComponents).toBe(userComponents)
  expect(result.pathChanges.get('首页/子页')).toBe('新首页/子页')
  expect(documents[0].title).toBe('首页')
})

const movedAt = '2026-01-02T00:00:00.000Z'

test('新文档保留拖入同级列表的位置，包括原有文档尚未排序时', () => {
  const root = document('root', '首页')
  const documents = [root, document('b', 'B', 'root'), document('a', 'A', 'root'), document('c', 'C', 'root')]
  const draft = document('new', 'Z', 'root')
  const next = insertDocumentInOrder(documents, draft, { targetId: 'a', position: 'after' }, 'en')
  const siblings = next.filter(({ parentId }) => parentId === 'root').sort(compareDocumentOrder)

  expect(siblings.map(({ id, order }) => [id, order])).toEqual([
    ['a', 0],
    ['new', 1],
    ['b', 2],
    ['c', 3]
  ])
  expect(next[0]).toBe(root)
  expect(documents.every(({ order }) => order === undefined)).toBe(true)
})

test('拖拽同级文档后的顺序写入资源并可从快照恢复', () => {
  const documents = [document('root', '首页'), document('a', 'A', 'root'), document('b', 'B', 'root')]
  const result = moveDocumentInWorkspace({
    documents,
    sourceId: 'b',
    drop: { targetId: 'a', position: 'before' },
    updatedAt: movedAt,
    userComponents: []
  })
  expect(result?.pathChanges.size).toBe(0)
  expect(result?.documents.find(({ id }) => id === 'b')?.updatedAt).toBe(timestamp)
  const store = new ResourceStore([])
  syncWorkspaceResources(store, { ...result!, userStyles: [], userDirectories: [] })
  const reopened = ResourceStore.fromSnapshot(store.exportItems())
  const siblings = readWorkspaceDocuments(reopened.listResources())
    .filter(({ parentId }) => parentId === 'root')
    .sort((left, right) => compareDocumentOrder(left, right))
  expect(siblings.map(({ id }) => id)).toEqual(['b', 'a'])
  expect(
    moveDocumentInWorkspace({
      documents: readWorkspaceDocuments(reopened.listResources()),
      sourceId: 'b',
      drop: { targetId: 'a', position: 'before' },
      updatedAt: movedAt,
      userComponents: []
    })
  ).toBeNull()
})

test('跨父级移动整个分支时同时更新后代路径和引用', () => {
  const documents = [
    document('root', '首页'),
    document('folder', '项目', 'root'),
    { ...document('note', '笔记', 'folder'), canonicalPath: '首页/项目/笔记' },
    { ...document('target', '归档'), source: '[笔记](首页/项目/笔记)' }
  ]
  const result = moveDocumentInWorkspace({
    documents,
    sourceId: 'folder',
    drop: { targetId: 'target', position: 'inside' },
    updatedAt: movedAt,
    userComponents: []
  })
  expect(result?.documents.find(({ id }) => id === 'folder')).toMatchObject({ parentId: 'target', order: 0 })
  expect(result?.documents.find(({ id }) => id === 'note')).toMatchObject({
    parentId: 'folder',
    canonicalPath: '归档/项目/笔记'
  })
  expect(result?.documents.find(({ id }) => id === 'target')?.source).toBe('[笔记](归档/项目/笔记)')
})

test('移动文档时只改写引用目标，保留链接文字和代码示例', () => {
  const source = [
    "import Project from '项目' with { resolver: 'documents' }",
    '',
    '[项目](项目#概览)',
    '[外链](https://example.test/项目)',
    '[项目][project]',
    '[project]: 项目',
    '<StoryLink path="项目">项目</StoryLink>',
    '项目是一个文档。',
    '',
    '`[项目](项目)`',
    '',
    '~~~mdx',
    "import Project from '项目' with { resolver: 'documents' }",
    '[项目](项目)',
    '~~~'
  ].join('\n')
  const documents = [
    document('project', '项目'),
    document('target', '项目 归档'),
    { ...document('reader', '索引'), contentType: 'text/mdx' as const, source }
  ]
  const result = moveDocumentInWorkspace({
    documents,
    sourceId: 'project',
    drop: { targetId: 'target', position: 'inside' },
    updatedAt: movedAt,
    userComponents: []
  })
  expect(result?.documents.find(({ id }) => id === 'reader')?.source).toBe(
    source
      .replace("from '项目'", "from '项目 归档/项目'")
      .replace('[项目](项目#概览)', '[项目](<项目 归档/项目#概览>)')
      .replace('[project]: 项目', '[project]: <项目 归档/项目>')
      .replace('path="项目"', 'path="项目 归档/项目"')
  )
})

test('阻止拖到自身子树和存在同名文档的位置', () => {
  const documents = [
    document('root', '首页'),
    document('folder', '项目', 'root'),
    { ...document('note', '笔记', 'folder'), canonicalPath: '首页/项目/笔记' },
    document('target', '归档'),
    { ...document('other', '项目', 'target'), canonicalPath: '归档/项目' }
  ]
  const options = { documents, sourceId: 'folder', updatedAt: movedAt, userComponents: [] }
  expect(() => moveDocumentInWorkspace({ ...options, drop: { targetId: 'note', position: 'after' } })).toThrow(
    /own subtree/
  )
  expect(() => moveDocumentInWorkspace({ ...options, drop: { targetId: 'target', position: 'inside' } })).toThrow(
    /exists under the destination/
  )
})
