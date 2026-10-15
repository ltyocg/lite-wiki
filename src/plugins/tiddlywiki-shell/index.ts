import type { ApplicationPluginModule } from '../../kernel/index.ts'
import { createPluginResourcePath } from '../../kernel/resources/resource-address.ts'

const tiddlyWikiShellPlugin = {
  assets: [
    {
      kind: 'stylesheet',
      path: createPluginResourcePath('@lite-wiki/tiddlywiki-shell', 'main.css'),
    },
  ],
  id: '@lite-wiki/tiddlywiki-shell',
  requires: ['@lite-wiki/wiki-domain'],
  shell: true,
  version: '1.0.0',
  register() {},
} satisfies ApplicationPluginModule

export default tiddlyWikiShellPlugin
