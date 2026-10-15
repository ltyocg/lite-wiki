import './preview-worker-dom-shim.ts'
import { compile } from '@mdx-js/mdx'
import remarkGfm from 'remark-gfm'
import { transform } from 'sucrase'
import { installPreviewCompilerDependencies } from './preview-compiler-dependencies.ts'

installPreviewCompilerDependencies({
  async compileMdx(source, format) {
    return String(
      await compile(source, {
        format,
        jsx: false,
        outputFormat: 'program',
        remarkPlugins: [remarkGfm],
      }),
    )
  },
  transformJsx(source, options) {
    return transform(source, {
      filePath: options?.fileName ?? 'lite-wiki-runtime-module.jsx',
      jsxRuntime: 'automatic',
      production: true,
      transforms: options?.typescript ? ['typescript', 'jsx'] : ['jsx'],
    }).code
  },
})
