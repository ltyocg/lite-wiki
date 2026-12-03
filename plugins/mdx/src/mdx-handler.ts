import type { ContentModuleCompileOptions } from '@lite-wiki/core'
import './mdx-dom-shim.ts'

export async function compile(source: string, options: ContentModuleCompileOptions): Promise<string> {
  // Worker 先执行本插件的 DOM shim，再求值可独立加载的共享编译依赖。
  const [{ compile: compileMdx }, { default: remarkGfm }] = await Promise.all([
    import('@mdx-js/mdx'),
    import('remark-gfm')
  ])
  return String(
    await compileMdx(source, {
      format: options.contentType === 'text/markdown' ? 'md' : 'mdx',
      jsx: false,
      outputFormat: 'program',
      providerImportSource: '@lite-wiki/mdx/components',
      remarkPlugins: [remarkGfm]
    })
  )
}
