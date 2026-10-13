import type {LiteWikiPlugin} from '../../kernel/index.ts'
import {wikiDomainPluginDefinition} from './manifest.ts'
import {wikiDomainServices, type WikiDomainServices} from './services.ts'

export const wikiDomainPluginId = wikiDomainPluginDefinition.id
export const wikiDomainServicesContributionType = 'wiki-domain.services'
export const wikiDomainServicesContributionId = 'default'

type CommitDocumentWorkspaceMutationInput = Parameters<WikiDomainServices['commitDocumentWorkspaceMutation']>[0]
type DeleteDocumentInput = Parameters<WikiDomainServices['deleteDocumentFromWorkspace']>[1]
type DeleteDocumentDocuments = Parameters<WikiDomainServices['deleteDocumentFromWorkspace']>[0]

export function createWikiDomainPlugin(): LiteWikiPlugin {
  return {
    id: wikiDomainPluginId,
    version: wikiDomainPluginDefinition.version,
    register(context) {
      context.registerContribution(
        wikiDomainServicesContributionType,
        wikiDomainServicesContributionId,
        wikiDomainServices,
      )
      context.registerCommand({
        id: 'wiki-domain.document.create-id',
        execute: () => wikiDomainServices.createDocumentId(),
      })
      context.registerCommand({
        id: 'wiki-domain.document.commit-workspace-mutation',
        execute: (input: CommitDocumentWorkspaceMutationInput) =>
          wikiDomainServices.commitDocumentWorkspaceMutation(input),
      })
      context.registerCommand({
        id: 'wiki-domain.document.delete',
        execute: (input: { documentId: DeleteDocumentInput; documents: DeleteDocumentDocuments }) =>
          wikiDomainServices.deleteDocumentFromWorkspace(input.documents, input.documentId),
      })
      context.registerCommand({
        id: 'wiki-domain.document.get-descendants',
        execute: (input: {
          documentId: string
          documents: Parameters<WikiDomainServices['getDocumentDescendantIds']>[0]
        }) => [...wikiDomainServices.getDocumentDescendantIds(input.documents, input.documentId)],
      })
    },
  }
}

export type { WikiDomainServices } from './services.ts'

export default createWikiDomainPlugin()
