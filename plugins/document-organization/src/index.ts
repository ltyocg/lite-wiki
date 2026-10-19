import type { ApplicationPluginModule } from '@lite-wiki/core'

const documentOrganizationPlugin = {
  id: '@lite-wiki/document-organization',
  requires: ['@lite-wiki/wiki-domain'],
  shell: false,
  version: '1.0.0',
  register() {},
} satisfies ApplicationPluginModule

export { documentOrganizationServices, type DocumentOrganizationServices } from './services.ts'

export default documentOrganizationPlugin
