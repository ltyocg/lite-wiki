import { compile } from '@mdx-js/mdx'
import remarkGfm from 'remark-gfm'
import { installPreviewCompilerDependencies } from './preview-compiler-dependencies.ts'

installPreviewCompilerDependencies({
  async compileMdx(source, format) {
    return String(
      await compile(source, {
        format,
        jsx: false,
        outputFormat: 'program',
        remarkPlugins: [remarkGfm]
      })
    )
  }
})
