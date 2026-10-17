import type { ApplicationPluginModule } from '@lite-wiki/core'
import { wikiDomainServices } from './services.ts'

const wikiDomainPlugin = {
  id: '@lite-wiki/wiki-domain',
  shell: false,
  version: '1.0.0',
  register(context) {
    context.registerContribution(wikiDomainServicesContributionKey, wikiDomainServices)
  },
} satisfies ApplicationPluginModule

export const wikiDomainServicesContributionKey = 'wiki-domain.services'

export type { WikiDomainServices } from './services.ts'
export { openDocumentEventName, type OpenDocumentEvent } from './protocol.ts'

export default wikiDomainPlugin
