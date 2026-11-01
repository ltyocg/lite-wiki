import { PluginHost } from '@lite-wiki/core'
import wikiDomainPlugin from '@lite-wiki/wiki-domain'
import { wikiDomainServices } from '@lite-wiki/wiki-domain/api'
import assert from 'node:assert/strict'
import { packageManifest } from './lib/plugin-fixtures.ts'

const host = new PluginHost()
host.register(packageManifest('wiki-domain'), wikiDomainPlugin)
await host.start()

const services = wikiDomainServices

const documentId = services.createWikiEntityId()
assert.match(documentId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)

const rootId = '3f1a2b4c-5d6e-4f7a-8b9c-0d1e2f3a4b5c'
const childId = '7c8d9e0f-1a2b-4c3d-8e9f-0a1b2c3d4e5f'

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
    system: true,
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
assert.deepEqual(descendants, [childId])

const mutation = services.commitDocumentWorkspaceMutation({
  nextDocuments: documents.map((document) =>
    document.id === rootId ? { ...document, slug: '新首页', title: '新首页' } : document
  ),
  previousDocuments: documents,
  updatedAt: '2026-10-13T00:00:00.000Z',
  userComponents: []
})
assert.equal(mutation.documents[0]?.canonicalPath, '新首页')
assert.equal(mutation.documents[1]?.canonicalPath, '新首页/子页')

const remainingDocuments = services.deleteDocumentFromWorkspace(documents, childId)
assert.equal(remainingDocuments.length, 1)

await host.stop()

console.log('Wiki Domain 第一方插件、直接 API 和文档组织服务测试通过。')
