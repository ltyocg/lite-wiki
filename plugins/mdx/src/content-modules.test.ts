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
  const compileMarkdown = getCompiler('text/markdown')
  const compileMdx = getCompiler('text/mdx')
  const markdown = await compileMarkdown('# 标题', { ...options, contentType: 'text/markdown' })
  expect(markdown).toMatch(/react\/jsx-runtime/)
  expect(markdown).toMatch(/h1/)

  const mdx = await compileMdx('export default function Doc() { return <p>内容</p> }', {
    ...options,
    contentType: 'text/mdx'
  })
  expect(mdx).toMatch(/react\/jsx-runtime/)
})

test('MDX 内容编译支持 GFM 扩展语法', async () => {
  const compile = getCompiler('text/markdown')
  const table = await compile('| 项目 | 状态 |\n| --- | --- |\n| MDX | 正常 |', {
    ...options,
    contentType: 'text/markdown'
  })
  expect(table).toMatch(/table/)
})

test('MDX 在无 DOM 的环境解码 HTML 字符引用，不修改全局 document', async () => {
  expect(globalThis.document).toBeUndefined()
  const compile = getCompiler('text/markdown')
  const source = await compile('&lt; &copy;', { ...options, contentType: 'text/markdown' })
  expect(source).toContain('< ©')
  expect(globalThis.document).toBeUndefined()
})
