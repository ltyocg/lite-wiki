import type { ApplicationPluginDefinition } from '../../kernel/application-types.ts'
import { createPluginResourcePath } from '../../kernel/resources/resource-address.ts'

export const workspaceUiPluginDefinition = {
  assets: [
    {
      kind: 'stylesheet',
      path: createPluginResourcePath('workspace-ui', 'main.css'),
    },
  ],
  dependencies: {
    '@zag-js/editable': '^1.45.0',
    '@zag-js/react': '^1.45.0',
    '@zag-js/select': '^1.45.0',
    '@zag-js/tree-view': '^1.45.0',
    clsx: '^2.1.1',
    'github-markdown-css': '^5.9.0',
    i18next: '^26.4.3',
    'lucide-react': '^1.55.0',
    'modern-normalize': '^3.0.1',
    react: '^19.3.0',
    'react-dom': '^19.3.0',
    'react-error-boundary': '^6.1.6',
    'react-i18next': '^17.0.16',
  },
  entry: createPluginResourcePath('workspace-ui', 'index.js'),
  id: 'lite-wiki.workspace-ui',
  resourceNamespace: 'workspace-ui',
  requires: {
    'lite-wiki.preview': '^1.0.0',
    'lite-wiki.wiki-domain': '^1.0.0',
  },
  shell: {
    entry: createPluginResourcePath('workspace-ui', 'layout.js'),
    exportName: 'mountWorkspaceUi',
  },
  sourceDirectory: 'plugins/workspace-ui',
  version: '1.0.0',
} satisfies ApplicationPluginDefinition
