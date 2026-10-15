import { type ApplicationPluginModule, createPluginResourcePath } from '@lite-wiki/core'

const tiddlyWikiShellPlugin = {
  assets: [
    {
      kind: 'stylesheet',
      path: createPluginResourcePath('@lite-wiki/tiddlywiki-shell', 'main.css'),
    },
  ],
  id: '@lite-wiki/tiddlywiki-shell',
  requires: ['@lite-wiki/document-organization'],
  shell: true,
  version: '1.0.0',
  register() {},
} satisfies ApplicationPluginModule

export default tiddlyWikiShellPlugin
