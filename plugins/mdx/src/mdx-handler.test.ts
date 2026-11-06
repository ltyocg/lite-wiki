import { expect, test } from 'vitest'
import { compile } from './mdx-handler.ts'

const options = { path: '示例文档', purpose: 'entity' as const, title: '示例文档' }

test('MDX handler 按 contentType 分派格式，输出 JSX 运行时程序', async () => {
  const markdown = await compile('# 标题', { ...options, contentType: 'text/markdown' })
  expect(markdown).toMatch(/react\/jsx-runtime/)
  expect(markdown).toMatch(/h1/)

  const mdx = await compile('export default function Doc() { return <p>内容</p> }', {
    ...options,
    contentType: 'text/mdx'
  })
  expect(mdx).toMatch(/react\/jsx-runtime/)
})

test('MDX handler 支持 GFM 扩展语法', async () => {
  const table = await compile('| 项目 | 状态 |\n| --- | --- |\n| MDX | 正常 |', {
    ...options,
    contentType: 'text/markdown'
  })
  expect(table).toMatch(/table/)
})

test('MDX handler 在没有 document 的环境安装最小 shim', () => {
  // 测试进程（Node）本身没有 document；模块加载时应已安装 createElement shim。
  const documentRef = (
    globalThis as unknown as { document?: { createElement: () => { innerHTML: string; textContent: string } } }
  ).document
  expect(typeof documentRef?.createElement).toBe('function')
  const element = documentRef!.createElement()
  element.innerHTML = '&lt;b&gt;'
  expect(element.textContent).toBe('<b>')
})
