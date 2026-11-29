import './mdx-dom-shim.ts'
import { compile as compileMdx } from '@mdx-js/mdx'
import remarkGfm from 'remark-gfm'

/**
 * MDX/Markdown 内容编译 handler。构建为 Preview Worker 可加载的自包含单文件模块；
 * 协议与 Core 编译底座的 `PreviewContentHandler` 结构兼容——协议类型不跨包
 * import（避免包循环），由 Preview Worker 加载时的形状校验和集成测试兜底。
 */

type ContentCompileOptions = {
  contentType: string
  path: string
  purpose: 'entity' | 'preview'
  title: string
}

export async function compile(source: string, options: ContentCompileOptions): Promise<string> {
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
