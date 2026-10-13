import assert from 'node:assert/strict'
import {PluginHost} from '../src/kernel/index.ts'
import {createWikiDomainPlugin, type WikiDomainServices, wikiDomainServicesContributionId, wikiDomainServicesContributionType} from '../src/plugins/wiki-domain/index.ts'

const host = new PluginHost({ kernelVersion: '1.0.0' })
host.register(createWikiDomainPlugin())
await host.start()

const services = host.contributions.get<WikiDomainServices>(
  wikiDomainServicesContributionType,
  wikiDomainServicesContributionId,
)
assert.ok(services)

const documentId = await host.commands.execute<void, string>('wiki-domain.document.create-id', undefined)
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
    updatedAt: '2026-10-13T00:00:00.000Z',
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
    updatedAt: '2026-10-13T00:00:00.000Z',
  },
]

const descendants = await host.commands.execute<{ documentId: string; documents: typeof documents }, string[]>(
  'wiki-domain.document.get-descendants',
  { documentId: 'doc_root', documents },
)
assert.deepEqual(descendants, ['doc_child'])

const mutation = await host.commands.execute<
  Parameters<WikiDomainServices['commitDocumentWorkspaceMutation']>[0],
  ReturnType<WikiDomainServices['commitDocumentWorkspaceMutation']>
>('wiki-domain.document.commit-workspace-mutation', {
  nextDocuments: documents.map((document) =>
    document.id === 'doc_root' ? { ...document, slug: '新首页', title: '新首页' } : document,
  ),
  previousDocuments: documents,
  updatedAt: '2026-10-13T00:00:00.000Z',
  userComponents: [],
})
assert.equal(mutation.documents[0]?.canonicalPath, '新首页')
assert.equal(mutation.documents[1]?.canonicalPath, '新首页/子页')

const remainingDocuments = await host.commands.execute<
  { documentId: string; documents: typeof documents },
  typeof documents
>('wiki-domain.document.delete', { documentId: 'doc_child', documents })
assert.equal(remainingDocuments.length, 1)

await host.stop()
assert.equal(host.contributions.get(wikiDomainServicesContributionType, wikiDomainServicesContributionId), undefined)

console.log('Wiki Domain 第一方插件、服务贡献和领域命令测试通过。')
