import type { ApplicationPluginDefinition } from '../../kernel/application-types.ts'
import { createPluginResourcePath } from '../../kernel/resources/resource-address.ts'

export const wikiDomainPluginDefinition = {
  dependencies: {
    i18next: '^26.4.3',
  },
  entry: createPluginResourcePath('wiki-domain', 'index.js'),
  id: 'lite-wiki.wiki-domain',
  resourceNamespace: 'wiki-domain',
  sourceDirectory: 'plugins/wiki-domain',
  version: '1.0.0',
} satisfies ApplicationPluginDefinition
