import type { ApplicationPluginModule } from '../../kernel/index.ts'
import { wikiDomainServices } from './services.ts'

const wikiDomainPlugin = {
  dependencies: {
    i18next: '^26.4.3',
  },
  id: '@lite-wiki/wiki-domain',
  shell: false,
  version: '1.0.0',
  register(context) {
    context.registerContribution(
      wikiDomainServicesContributionType,
      wikiDomainServicesContributionId,
      wikiDomainServices,
    )
  },
} satisfies ApplicationPluginModule

export const wikiDomainServicesContributionType = 'wiki-domain.services'
export const wikiDomainServicesContributionId = 'default'

export type { WikiDomainServices } from './services.ts'
export { openDocumentEventName, type OpenDocumentEvent } from './protocol.ts'

export default wikiDomainPlugin
