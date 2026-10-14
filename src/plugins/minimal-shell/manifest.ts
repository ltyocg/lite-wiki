import type { ApplicationPluginDefinition } from '../../kernel/index.ts'

export const minimalShellPluginDefinition = {
  entry: 'lw://system/plugins/minimal-shell/index.js',
  id: 'lite-wiki.minimal-shell',
  shell: {
    entry: 'lw://system/plugins/minimal-shell/layout.js',
    exportName: 'mountMinimalShell',
  },
  version: '1.0.0',
} satisfies ApplicationPluginDefinition
