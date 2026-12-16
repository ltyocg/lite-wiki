import { expect, test } from 'vitest'
import { type PageDraft, planPageEdit } from './page-edit.ts'
import type { WikiContent } from './wiki-storage.ts'

test('草稿规划不覆盖已应用的内容，校验失败也不改变输入快照', () => {
  const empty: WikiContent = { documents: [], userComponents: [], userStyles: [], userDirectories: [] }
  const draft: PageDraft = {
    contentType: 'text/markdown',
    title: '首页',
    parentId: null,
    source: '# 已应用',
    previewSource: ''
  }
  const saved = planPageEdit(empty, null, draft, { documentId: 'home', updatedAt: '1' })
  const next = planPageEdit(
    saved.wiki,
    saved.page,
    { ...draft, source: '# 草稿' },
    { documentId: 'home', updatedAt: '2' }
  )
  expect(empty.documents).toEqual([])
  expect(next.wiki.documents[0].source).toBe('# 草稿')
  expect(() => planPageEdit(saved.wiki, null, draft, { documentId: 'other', updatedAt: '2' })).toThrow(
    expect.objectContaining({ translationKey: '@lite-wiki/wiki-domain:duplicateDocument' })
  )
  expect(saved.wiki.documents[0].source).toBe('# 已应用')
})
