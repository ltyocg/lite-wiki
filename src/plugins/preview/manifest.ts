import type {ApplicationPluginDefinition} from '../../kernel/index.ts'

export const previewPluginDefinition = {
  assets: [
    {
      kind: 'classic-script',
      path: 'lw://system/plugins/preview/preview-compiler-vendor.js',
    },
  ],
  entry: 'lw://system/plugins/preview/index.js',
  id: 'lite-wiki.preview',
  version: '1.0.0',
} satisfies ApplicationPluginDefinition
