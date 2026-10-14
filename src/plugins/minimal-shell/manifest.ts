import type { ApplicationPluginDefinition } from '../../kernel/application-types.ts'
import { createPluginResourcePath } from '../../kernel/resources/resource-address.ts'

export const minimalShellPluginDefinition = {
  entry: createPluginResourcePath('minimal-shell', 'index.js'),
  id: 'lite-wiki.minimal-shell',
  resourceNamespace: 'minimal-shell',
  shell: {
    entry: createPluginResourcePath('minimal-shell', 'layout.js'),
    exportName: 'mountMinimalShell',
  },
  sourceDirectory: 'plugins/minimal-shell',
  version: '1.0.0',
} satisfies ApplicationPluginDefinition
