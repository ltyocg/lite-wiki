import type { ApplicationPluginModule } from '@lite-wiki/core'

const wikiDomainPlugin = {
  id: '@lite-wiki/wiki-domain',
  shell: false,
  version: '1.0.0',
  register() {},
} satisfies ApplicationPluginModule

export { wikiDomainServices, type WikiDomainServices } from './services.ts'
export { openDocumentEventName, type OpenDocumentEvent } from './protocol.ts'

export default wikiDomainPlugin
