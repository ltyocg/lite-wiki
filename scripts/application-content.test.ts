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
