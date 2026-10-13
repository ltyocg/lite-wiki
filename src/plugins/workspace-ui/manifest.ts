import type {ApplicationPluginDefinition} from '../../kernel/index.ts'

export const workspaceUiPluginDefinition = {
  assets: [
    {
      kind: 'stylesheet',
      path: 'lw://system/plugins/workspace-ui/main.css',
    },
  ],
  entry: 'lw://system/plugins/workspace-ui/index.js',
  id: 'lite-wiki.workspace-ui',
  requires: {
    'lite-wiki.preview': '^1.0.0',
    'lite-wiki.wiki-domain': '^1.0.0',
  },
  shell: {
    entry: 'lw://system/plugins/workspace-ui/layout.js',
    exportName: 'mountWorkspaceUi',
  },
  version: '1.0.0',
} satisfies ApplicationPluginDefinition
