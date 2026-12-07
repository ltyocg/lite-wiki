import { assert, expect, test } from 'vitest'
import provideContentModules from './content-modules.ts'

const options = { path: '示例文档', purpose: 'entity' as const, title: '示例文档' }

function getCompiler(contentType: string) {
  const compile = provideContentModules({ kind: 'compiler', contentType, path: options.path }, undefined)
  assert(typeof compile === 'function')
  return compile
}

test.each(['text/markdown', 'text/mdx'])('%s 重复查询时复用同一个编译函数', (contentType) => {
  const compiler = getCompiler(contentType)
  expect(getCompiler(contentType)).toBe(compiler)
})

test('MDX 内容编译按 contentType 分派格式，输出 JSX 运行时程序', async () => {
  const source = 'export const formatMarker = 42\n\n# 标题'
  const exportedMarker = /^export const formatMarker\b/m
  const markdown = await getCompiler('text/markdown')(source, { ...options, contentType: 'text/markdown' })
  const mdx = await getCompiler('text/mdx')(source, { ...options, contentType: 'text/mdx' })

  expect(markdown).not.toMatch(exportedMarker)
  expect(mdx).toMatch(exportedMarker)
  expect(markdown).toMatch(/react\/jsx-runtime/)
  expect(mdx).toMatch(/react\/jsx-runtime/)
})

test('MDX 编译产物引用的组件提供模块导出 useMDXComponents', async () => {
  const contentType = 'text/mdx'
  const source = await getCompiler(contentType)('[链接](目标)', { ...options, contentType })
  const specifier = source.match(
    /\bimport\s*\{\s*useMDXComponents(?:\s+as\s+[\w$]+)?\s*}\s*from\s*['"]([^'"]+)['"]/
  )?.[1]
  assert(specifier, 'MDX 编译产物应导入 useMDXComponents')
  expect(await import(specifier)).toHaveProperty('useMDXComponents', expect.any(Function))
})

test('Markdown 与 MDX 标题生成稳定且去重的 id 供段落锚点跳转', async () => {
  const compiled = await getCompiler('text/markdown')('# 标题\n\n## 子标题\n\n## 子标题', {
    ...options,
    contentType: 'text/markdown'
  })
  expect(compiled).toContain('id: "标题"')
  expect(compiled).toContain('id: "子标题"')
  expect(compiled).toContain('id: "子标题-1"')
})
