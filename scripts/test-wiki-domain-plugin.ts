import { PluginHost } from '@lite-wiki/core'
import documentOrganizationPlugin from '@lite-wiki/document-organization'
import { documentOrganizationServices } from '@lite-wiki/document-organization/api'
import wikiDomainPlugin from '@lite-wiki/wiki-domain'
import { wikiDomainServices } from '@lite-wiki/wiki-domain/api'
import assert from 'node:assert/strict'
import { packageManifest } from './lib/plugin-fixtures.ts'

const host = new PluginHost()
host.register(packageManifest('wiki-domain'), wikiDomainPlugin)
host.register(packageManifest('document-organization'), documentOrganizationPlugin)
await host.start()

const services = wikiDomainServices
const organization = documentOrganizationServices

const documentId = services.createDocumentId()
assert.match(documentId, /^doc_[A-Za-z0-9-]+$/)

const documents = [
  {
    canonicalPath: '首页',
    contentType: 'text/markdown' as const,
    createdAt: '2026-10-13T00:00:00.000Z',
    id: 'doc_root',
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
    id: 'doc_child',
    kind: 'document' as const,
    parentId: 'doc_root',
    slug: '子页',
    source: '# 子页',
    title: '子页',
    updatedAt: '2026-10-13T00:00:00.000Z'
  }
]

const descendants = [...organization.getDocumentDescendantIds(documents, 'doc_root')]
assert.deepEqual(descendants, ['doc_child'])

const mutation = organization.commitDocumentWorkspaceMutation({
  nextDocuments: documents.map((document) =>
    document.id === 'doc_root' ? { ...document, slug: '新首页', title: '新首页' } : document
  ),
  previousDocuments: documents,
  updatedAt: '2026-10-13T00:00:00.000Z',
  userComponents: []
})
assert.equal(mutation.documents[0]?.canonicalPath, '新首页')
assert.equal(mutation.documents[1]?.canonicalPath, '新首页/子页')

const remainingDocuments = organization.deleteDocumentFromWorkspace(documents, 'doc_child')
assert.equal(remainingDocuments.length, 1)

await host.stop()

console.log('Wiki Domain 第一方插件、直接 API 和文档组织服务测试通过。')
