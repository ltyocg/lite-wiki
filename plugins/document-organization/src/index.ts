import type { ApplicationPluginModule } from '@lite-wiki/core'
import { documentOrganizationServices } from './services.ts'

const documentOrganizationPlugin = {
  id: '@lite-wiki/document-organization',
  requires: ['@lite-wiki/wiki-domain'],
  shell: false,
  version: '1.0.0',
  register(context) {
    context.registerContribution(documentOrganizationServicesContributionKey, documentOrganizationServices)
  },
} satisfies ApplicationPluginModule

export const documentOrganizationServicesContributionKey = 'document-organization.services'

export type { DocumentOrganizationServices } from './services.ts'

export default documentOrganizationPlugin
