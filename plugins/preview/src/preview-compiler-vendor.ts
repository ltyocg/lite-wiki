import { readRuntimeCompiler } from '@lite-wiki/runtime-bridge'
import { compile } from '@mdx-js/mdx'
import remarkGfm from 'remark-gfm'
import { installPreviewCompilerDependencies } from './preview-compiler-dependencies.ts'

const runtimeCompiler = readRuntimeCompiler()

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
    return runtimeCompiler.transform(source, {
      filePath: options?.fileName ?? 'lite-wiki-runtime-module.jsx',
      jsxRuntime: 'automatic',
      production: true,
      transforms: options?.typescript ? ['typescript', 'jsx'] : ['jsx'],
    })
  },
})
