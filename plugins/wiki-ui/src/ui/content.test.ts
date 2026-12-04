import { type Resource, ResourceStore } from '@lite-wiki/core'
import { createComponentResourceId, documentsBundle, readWikiContent } from '@lite-wiki/wiki-domain/helpers'
import { expect, test, vi } from 'vitest'
import { savePage, type Translate } from './content.ts'

const t = ((key: string) => key) as Translate

function document(id: string, source: string, contentType = 'text/mdx'): Resource {
  return {
    id,
    content: { mimeType: contentType, data: source },
    fields: { resourceType: 'document', slug: id, title: id, parentId: null }
  }
}

function component(path: string, readonly?: boolean): Resource {
  return {
    id: createComponentResourceId(path),
    readonly,
    content: { mimeType: 'text/tsx', data: 'export default () => null' },
    fields: { resourceType: 'component', title: path, custom: { retained: true } }
  }
}

test('保存正文只修改目标记录，未编辑的文档和文件原样保留', () => {
  const first = document('first', 'original', 'text/plain')
  const other = document('other', 'other', 'text/plain')
  const unchangedFile = component('Other.tsx')
  const store = new ResourceStore([{ ...documentsBundle, entries: [first, other] }, unchangedFile])
  const [page] = readWikiContent(store).documents
  const listener = vi.fn()
  store.subscribe(listener)

  savePage(store, page, { ...page, source: 'edited', previewSource: '' }, t)

  expect(store.getResource(first.id)?.content.data).toBe('edited')
  expect(store.getResource(other.id)).toStrictEqual(other)
  expect(store.getResource(unchangedFile.id)).toStrictEqual(unchangedFile)
  expect(listener).toHaveBeenCalledExactlyOnceWith({
    changes: [{ id: first.id, previous: first, next: expect.objectContaining({ id: first.id }) }],
    bundleIds: [documentsBundle.id]
  })
})

test('组件重命名只通知一次，监听者已能读到新文件和新引用', () => {
  const old = component('A.tsx')
  const to = createComponentResourceId('B.tsx')
  const article = document('article', `import A from '${old.id}'\n\n<A />`)
  const store = new ResourceStore([{ ...documentsBundle, entries: [article] }, old])
  const [page] = readWikiContent(store).userComponents
  const listener = vi.fn(() => {
    expect(store.getResource(old.id)).toBeNull()
    expect(store.getResource(to)).not.toBeNull()
    expect(store.getResource(article.id)?.content.data).toContain(`from '${to}'`)
  })
  store.subscribe(listener)

  expect(savePage(store, page, { ...page, title: 'B.tsx', parentId: null }, t)).toBe(to)
  expect(listener).toHaveBeenCalledTimes(1)
  expect(store.revision).toBe(1)
})

test.each([false, true])('只读组件改名被拒绝且不改变文档引用（存在可写覆盖：%s）', (overlay) => {
  const old = component('A.tsx', true)
  const article = document('article', `import A from '${old.id}'\n\n<A />`)
  const files = overlay ? [old, component('A.tsx')] : [old]
  const store = new ResourceStore([{ ...documentsBundle, entries: [article] }, ...files])
  const [page] = readWikiContent(store).userComponents
  const before = store.exportItems()
  const listener = vi.fn()
  store.subscribe(listener)

  expect(() => savePage(store, page, { ...page, title: 'B.tsx', parentId: null }, t)).toThrow(/read-only file/)
  expect(store.exportItems()).toStrictEqual(before)
  expect(listener).not.toHaveBeenCalled()
})
