import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { loadApplicationContent } from './lib/application-content.ts'

test('发布内容保留 TXT 文档的 MIME 类型和原文', async () => {
  await using temporary = await fs.mkdtempDisposable(path.join(os.tmpdir(), 'lite-wiki-content-'))
  const content = path.join(temporary.path, 'content')
  await fs.mkdir(content)
  const source = '\n  # 标题\r\n<b>正文</b>\n'
  await fs.writeFile(
    path.join(content, 'documents.json'),
    JSON.stringify({
      format: 'lite-wiki',
      documents: [{ id: 'plain', title: '纯文本', slug: '纯文本', parentId: null, contentType: 'text/plain', source }]
    })
  )

  const entries = await loadApplicationContent(temporary.path)
  expect(entries).toHaveLength(1)
  expect(entries[0]).toMatchObject({
    bundle: { id: '$:/documents' },
    data: source,
    type: 'text/plain',
    fields: { contentType: 'text/plain', resourceType: 'document' }
  })
})

test.each([
  {
    name: '重复 ID',
    documents: [
      { id: 'same', parentId: null },
      { id: 'same', parentId: null }
    ],
    error: /documents\[0\].*documents\[1\].*ID 重复：same/
  },
  {
    name: '缺失父文档',
    documents: [{ id: 'child', parentId: 'missing' }],
    error: /content\/documents\.json:.*missing parentId/
  },
  {
    name: '父子成环',
    documents: [
      { id: 'first', parentId: 'second' },
      { id: 'second', parentId: 'first' }
    ],
    error: /content\/documents\.json:.*cycle/
  }
])('发布内容拒绝$name', async ({ documents, error }) => {
  await using temporary = await fs.mkdtempDisposable(path.join(os.tmpdir(), 'lite-wiki-content-'))
  const content = path.join(temporary.path, 'content')
  await fs.mkdir(content)
  await fs.writeFile(
    path.join(content, 'documents.json'),
    JSON.stringify({
      format: 'lite-wiki',
      documents: documents.map((node, index) => ({ ...node, title: `文档 ${index}`, slug: `doc-${index}`, source: '' }))
    })
  )
  await expect(loadApplicationContent(temporary.path)).rejects.toThrow(error)
})

test('发布组件只读取同目录同后缀的预览文件，且不单独发布预览文件', async () => {
  await using temporary = await fs.mkdtempDisposable(path.join(os.tmpdir(), 'lite-wiki-content-'))
  const content = path.join(temporary.path, 'content')
  const components = path.join(content, 'components')
  const rootPreview = '\nexport default { props: { children: <p>TSX 预览</p> } }\n'
  const nestedPreview = 'export default { props: { children: <p>JSX 预览</p> } }\n'
  await fs.mkdir(path.join(components, 'nested'), { recursive: true })
  await fs.writeFile(path.join(content, 'documents.json'), JSON.stringify({ format: 'lite-wiki', documents: [] }))
  const files = {
    'Panel.tsx': 'export default function Panel() { return <p /> }\n',
    'Panel.preview.tsx': rootPreview,
    'nested/Panel.jsx': 'export default function Panel() { return <p /> }\n',
    'nested/Panel.preview.jsx': nestedPreview,
    'Plain.tsx': 'export default function Plain() { return null }\n',
    'Plain.preview.jsx': 'export default { props: {} }\n'
  }
  await Promise.all(Object.entries(files).map(([name, source]) => fs.writeFile(path.join(components, name), source)))

  const entries = await loadApplicationContent(temporary.path)
  expect(entries).toHaveLength(3)
  const byPath = new Map(entries.map((entry) => [entry.path, entry]))
  expect(byPath.get('$:/components/Panel.tsx')).toMatchObject({
    data: files['Panel.tsx'],
    fields: { previewSource: rootPreview },
    type: 'text/tsx'
  })
  expect(byPath.get('$:/components/nested/Panel.jsx')).toMatchObject({
    data: files['nested/Panel.jsx'],
    fields: { previewSource: nestedPreview },
    type: 'text/jsx'
  })
  expect(byPath.get('$:/components/Plain.tsx')?.fields).toBeDefined()
  expect(byPath.get('$:/components/Plain.tsx')?.fields).not.toHaveProperty('previewSource')
})
