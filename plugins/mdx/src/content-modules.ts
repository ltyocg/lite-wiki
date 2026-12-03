import { type ContentModuleCompileOptions, definePluginContentModules } from '@lite-wiki/core/content-modules'
import { compile } from '@mdx-js/mdx'
import remarkGfm from 'remark-gfm'

export default definePluginContentModules((request) =>
  request.kind === 'compiler' && (request.contentType === 'text/markdown' || request.contentType === 'text/mdx')
    ? compileMarkdown
    : null
)

async function compileMarkdown(source: string, { contentType }: ContentModuleCompileOptions): Promise<string> {
  return String(
    await compile(source, {
      format: contentType === 'text/markdown' ? 'md' : 'mdx',
      jsx: false,
      outputFormat: 'program',
      providerImportSource: '@lite-wiki/mdx/components',
      remarkPlugins: [remarkGfm]
    })
  )
}
