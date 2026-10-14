import type { ApplicationPluginDefinition } from '../../kernel/application-types.ts'
import { createPluginResourcePath } from '../../kernel/resources/resource-address.ts'

export const tiddlyWikiShellPluginDefinition = {
  assets: [
    {
      kind: 'stylesheet',
      path: createPluginResourcePath('tiddlywiki-shell', 'main.css'),
    },
  ],
  entry: createPluginResourcePath('tiddlywiki-shell', 'index.js'),
  id: 'lite-wiki.tiddlywiki-shell',
  requires: {
    'lite-wiki.wiki-domain': '^1.0.0',
  },
  resourceNamespace: 'tiddlywiki-shell',
  shell: {
    entry: createPluginResourcePath('tiddlywiki-shell', 'layout.js'),
  },
  sourceDirectory: 'plugins/tiddlywiki-shell',
  version: '1.0.0',
} satisfies ApplicationPluginDefinition
