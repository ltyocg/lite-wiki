import type { ApplicationPluginDefinition } from '../../kernel/index.ts'

export const wikiDomainPluginDefinition = {
  dependencies: {
    i18next: '^26.4.3',
  },
  entry: 'lw://system/plugins/wiki-domain/index.js',
  id: 'lite-wiki.wiki-domain',
  version: '1.0.0',
} satisfies ApplicationPluginDefinition
