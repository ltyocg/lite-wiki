import { expect, test } from 'vitest'
import { wikiDomainServices } from './api.ts'

test('Wiki Domain 直接 API 和文档组织服务无需激活', () => {
  const services = wikiDomainServices

  const documentId = services.createWikiEntityId()
  expect(documentId).toMatch(/^[0-9A-Za-z]{22}$/)

  const rootId = '55VqPoJH29YOgBbKhNNufG'
  const childId = '0SIiyZQZkcsR1Sl5xf21Vd'

  const documents = [
    {
      canonicalPath: '首页',
      contentType: 'text/markdown' as const,
      createdAt: '2026-10-13T00:00:00.000Z',
      id: rootId,
      kind: 'document' as const,
      parentId: null,
      slug: '首页',
      source: '# 首页',
      title: '首页',
      updatedAt: '2026-10-13T00:00:00.000Z'
    },
    {
      canonicalPath: '首页/子页',
      contentType: 'text/markdown' as const,
      createdAt: '2026-10-13T00:00:00.000Z',
      id: childId,
      kind: 'document' as const,
      parentId: rootId,
      slug: '子页',
      source: '# 子页',
      title: '子页',
      updatedAt: '2026-10-13T00:00:00.000Z'
    }
  ]

  const descendants = [...services.getDocumentDescendantIds(documents, rootId)]
  expect(descendants).toStrictEqual([childId])

  const mutation = services.commitDocumentWorkspaceMutation({
    nextDocuments: documents.map((document) =>
      document.id === rootId ? { ...document, slug: '新首页', title: '新首页' } : document
    ),
    previousDocuments: documents,
    updatedAt: '2026-10-13T00:00:00.000Z',
    userComponents: []
  })
  expect(mutation.documents[0]?.canonicalPath).toBe('新首页')
  expect(mutation.documents[1]?.canonicalPath).toBe('新首页/子页')

  const remainingDocuments = services.deleteDocumentFromWorkspace(documents, childId)
  expect(remainingDocuments.length).toBe(1)
})
