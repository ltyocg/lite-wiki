import { expect, test } from 'vitest'
import { commitDocumentWorkspaceMutation } from './document-workspace.ts'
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
