import type { LiteWikiPlugin } from '../../kernel/index.ts'
import { wikiDomainPluginDefinition } from './manifest.ts'
import { wikiDomainServices } from './services.ts'

export const wikiDomainPluginId = wikiDomainPluginDefinition.id
export const wikiDomainServicesContributionType = 'wiki-domain.services'
export const wikiDomainServicesContributionId = 'default'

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
    },
  }
}

export type { WikiDomainServices } from './services.ts'
export { openDocumentEventName, type OpenDocumentEvent } from './protocol.ts'

export default createWikiDomainPlugin()
