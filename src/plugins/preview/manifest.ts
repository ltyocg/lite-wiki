import type { ApplicationPluginDefinition } from '../../kernel/index.ts'

export const previewPluginDefinition = {
  assets: [
    {
      kind: 'classic-script',
      path: 'lw://system/plugins/preview/preview-compiler-vendor.js',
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
  entry: 'lw://system/plugins/preview/index.js',
  id: 'lite-wiki.preview',
  version: '1.0.0',
} satisfies ApplicationPluginDefinition
