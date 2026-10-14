import type { ApplicationPluginDefinition } from '../../kernel/application-types.ts'
import { createPluginResourcePath } from '../../kernel/resources/resource-address.ts'

export const previewPluginDefinition = {
  assets: [
    {
      kind: 'classic-script',
      path: createPluginResourcePath('preview', 'preview-compiler-vendor.js'),
    },
  ],
  dependencies: {
    '@mdx-js/mdx': '^3.1.1',
    react: '^19.3.0',
    'react-error-boundary': '^6.1.6',
    'react-i18next': '^17.0.16',
    'remark-gfm': '^4.0.1',
    sucrase: '^3.35.1',
  },
  entry: createPluginResourcePath('preview', 'index.js'),
  id: 'lite-wiki.preview',
  resourceNamespace: 'preview',
  sourceDirectory: 'plugins/preview',
  version: '1.0.0',
} satisfies ApplicationPluginDefinition
