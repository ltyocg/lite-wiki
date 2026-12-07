import { type ContentModuleCompileOptions, definePluginContentModules } from '@lite-wiki/core/content-modules'
import { createProcessor } from '@mdx-js/mdx'
import remarkGfm from 'remark-gfm'

type HastNode = {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

const processors = new Map<'md' | 'mdx', ReturnType<typeof createProcessor>>()

function getProcessor(format: 'md' | 'mdx') {
  let processor = processors.get(format)
  if (!processor) {
    processor = createProcessor({
      format,
      jsx: false,
      outputFormat: 'program',
      providerImportSource: '@lite-wiki/mdx/components',
      remarkPlugins: [remarkGfm],
      rehypePlugins: [rehypeHeadingIds]
    })
    processors.set(format, processor)
  }
  return processor
}

function rehypeHeadingIds() {
  const extractText = (node: HastNode): string =>
    node.type === 'text' ? (node.value ?? '') : (node.children?.map(extractText).join('') ?? '')

  return (tree: HastNode) => {
    const counts = new Map<string, number>()
    const visit = (node: HastNode) => {
      if (node.type === 'element' && node.tagName && /^h[1-6]$/.test(node.tagName)) {
        const properties = (node.properties ??= {})
        if (typeof properties.id !== 'string' || properties.id === '') {
          const base = slugifyHeading(extractText(node))
          if (base) {
            const seen = counts.get(base) ?? 0
            counts.set(base, seen + 1)
            properties.id = seen === 0 ? base : `${base}-${seen}`
          }
        }
      }
      if (node.children) for (const child of node.children) visit(child)
    }
    visit(tree)
  }
}

function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-')
}

export default definePluginContentModules((request) =>
  request.kind === 'compiler' && (request.contentType === 'text/markdown' || request.contentType === 'text/mdx')
    ? compileMarkdown
    : null
)

async function compileMarkdown(source: string, { contentType }: ContentModuleCompileOptions) {
  return String(await getProcessor(contentType === 'text/markdown' ? 'md' : 'mdx').process(source))
}
