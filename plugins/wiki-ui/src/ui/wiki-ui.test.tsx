import { type Resource, ResourceStore } from '@lite-wiki/core'
import { ApplicationHostContext } from '@lite-wiki/react/hooks'
import { documentsBundle, readWikiContent } from '@lite-wiki/wiki-domain/helpers'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { installAttributeStyleMapStub } from '../../../../scripts/lib/dom-stubs.ts'
import { fixtureApplicationHost, fixtureLocalization } from '../../../../scripts/lib/localization-fixtures.ts'
import { moveDocument, savePage } from './content.ts'
import type { LoadPage } from './page-loader.ts'
import { WikiUI } from './wiki-ui.tsx'

function documentResource(id: string, title: string, parentId: string | null = null): Resource {
  return {
    id,
    content: { mimeType: 'text/markdown', data: '' },
    fields: {
      contentType: 'text/markdown',
      parentId,
      resourceType: 'document',
      slug: id,
      title
    },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
}

const article = documentResource('another-page', 'Another page')
const home = documentResource('home', 'Home')
const child = documentResource('child', 'Child page', home.id)

async function mountWikiUI(entries: Resource[], hash = '', load = vi.fn<LoadPage>(async () => null)) {
  const localization = fixtureLocalization()
  const { window } = new JSDOM('', { url: 'file:///lite-wiki.html' + hash })
  installAttributeStyleMapStub(window.document)
  vi.stubGlobal('window', window)
  vi.stubGlobal('document', window.document)
  vi.stubGlobal('Document', window.Document)
  vi.stubGlobal('FormData', window.FormData)
  vi.stubGlobal('AbortController', window.AbortController)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  window.scrollTo = vi.fn()
  Object.assign(window.HTMLElement.prototype, { scrollIntoView: vi.fn(), attachEvent: vi.fn(), detachEvent: vi.fn() })

  const resourceStore = new ResourceStore([{ ...documentsBundle, entries }])
  const application = fixtureApplicationHost({ document: window.document, resourceStore, localization })
  const host = window.document.body
  const root = createRoot(host)
  const onPendingChange = vi.fn()
  const unmount = () => {
    act(() => root.unmount())
    vi.unstubAllGlobals()
    window.close()
  }
  try {
    await act(async () => {
      root.render(
        <ApplicationHostContext value={application}>
          <WikiUI load={load} optionalPlugins={[]} initialPending={false} onPendingChange={onPendingChange} />
        </ApplicationHostContext>
      )
    })
    return { window, host, resourceStore, onPendingChange, load, t: localization.t, unmount }
  } catch (error) {
    unmount()
    throw error
  }
}

test.each([
  { name: 'jumps to the first root document', entries: [child, home, article], homeHash: '#page=home' },
  { name: 'clears the hash in an empty wiki', entries: [], homeHash: '' }
])('an unknown page hash $name', async ({ entries, homeHash }) => {
  const { window, host, unmount } = await mountWikiUI(entries, '#page=123&section=old-heading')
  const renderedPage = () => host.querySelector('main article')?.getAttribute('aria-label')
  const navigate = (hash: string) =>
    act(async () => {
      const changed = new Promise<void>((resolve) =>
        window.addEventListener('hashchange', () => resolve(), { once: true })
      )
      window.location.hash = hash
      await changed
    })

  try {
    expect(window.location.hash).toBe(homeHash)
    expect(window.history.length).toBe(1)

    if (!homeHash) {
      expect(host.querySelector('main h1')?.textContent).toBe('LiteWiki')
      expect(host.querySelector('main button')?.textContent).toBe('newPage')
      return
    }

    expect(renderedPage()).toBe('Home')
    await navigate('#page=another-page&section=heading')
    expect(renderedPage()).toBe('Another page')
    expect(window.location.hash).toBe('#page=another-page&section=heading')

    await navigate('#page=missing&section=old-heading')
    expect(renderedPage()).toBe('Home')
    expect(window.location.hash).toBe(homeHash)
    expect(window.history.length).toBe(3)
  } finally {
    unmount()
  }
})

test('导航和卸载会中止页面预览，迟到的结果不更新当前页面', async () => {
  const oldPreview = Promise.withResolvers<string>()
  const nextPreview = Promise.withResolvers<string>()
  const load = vi.fn<LoadPage>().mockReturnValueOnce(oldPreview.promise).mockReturnValueOnce(nextPreview.promise)
  const entries = [home, article].map((entry) => ({ ...entry, content: { ...entry.content, data: '# Preview' } }))
  const { window, host, unmount } = await mountWikiUI(entries, '#page=home', load)
  try {
    expect(load.mock.calls[0]?.[2].aborted).toBe(false)
    await act(async () => {
      const changed = new Promise<void>((resolve) =>
        window.addEventListener('hashchange', () => resolve(), { once: true })
      )
      window.location.hash = '#page=another-page'
      await changed
    })
    expect(load.mock.calls[0]?.[2].aborted).toBe(true)
    expect(load.mock.calls[1]?.[2].aborted).toBe(false)
    await act(async () => nextPreview.resolve('当前预览'))
    await act(async () => oldPreview.resolve('过期预览'))
    expect(host.textContent).toContain('当前预览')
    expect(host.textContent).not.toContain('过期预览')
  } finally {
    unmount()
  }
  expect(load.mock.calls[1]?.[2].aborted).toBe(true)
})

test('the sidebar and home track Bundle order, and a reorder is a pending change', async () => {
  const { host, resourceStore, onPendingChange, t, unmount } = await mountWikiUI([article, home])
  const documentIds = () =>
    Array.from(host.querySelectorAll('[data-document-id]'), (row) => row.getAttribute('data-document-id'))
  const renderedPage = () => host.querySelector('main article')?.getAttribute('aria-label')
  const changes = vi.fn()
  resourceStore.subscribe(changes)
  try {
    expect(documentIds()).toEqual([article.id, home.id])
    expect(renderedPage()).toBe('Another page')
    await act(async () => {
      moveDocument(resourceStore, home.id, { targetId: article.id, position: 'before' })
    })
    expect(documentIds()).toEqual([home.id, article.id])
    expect(renderedPage()).toBe('Home')
    expect(changes).toHaveBeenCalledExactlyOnceWith({ changes: [], bundleIds: [documentsBundle.id] })
    expect(onPendingChange).toHaveBeenCalledExactlyOnceWith(true)

    const [first] = readWikiContent(resourceStore).documents
    await act(async () => {
      savePage(resourceStore, first, { ...first, source: '# Edited', previewSource: '' }, t)
    })
    expect(documentIds()).toEqual([home.id, article.id])
    expect(resourceStore.getResource(home.id)?.content.data).toBe('# Edited')
  } finally {
    unmount()
  }
})

test('a TXT document is edited without a preview and saved and read as literal text', async () => {
  const { window, host, resourceStore, load, unmount } = await mountWikiUI([])
  const source = '\n# 标题\n  <b>原文</b> & [链接](首页)\n\t最后一行  '
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    await act(async () => host.querySelector<HTMLButtonElement>('main button')!.click())
    const form = host.querySelector<HTMLFormElement>('#wiki-edit-form')!
    form.querySelector<HTMLInputElement>('input[name="title"]')!.value = '纯文本'
    const format = form.querySelector<HTMLSelectElement>('select[name="format"]')!
    expect(Array.from(format.options, ({ value }) => value)).toEqual(['text/markdown', 'text/mdx', 'text/plain'])
    const preview = () => host.querySelector('#wiki-editor section[aria-label="preview"]')
    expect(preview()).not.toBeNull()
    const editor = host.querySelector<HTMLTextAreaElement>('textarea[name="source"]')!
    editor.value = source
    format.value = 'text/plain'
    await act(async () => {
      format.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    await act(async () => vi.advanceTimersByTimeAsync(200))
    expect(preview()).toBeNull()
    expect(host.querySelector('textarea[name="source"]')).toBe(editor)
    expect(editor.value).toBe(source)
    expect(load).not.toHaveBeenCalled()

    vi.useRealTimers()
    await act(async () => {
      const changed = new Promise<void>((resolve) =>
        window.addEventListener('hashchange', () => resolve(), { once: true })
      )
      form.requestSubmit()
      await changed
    })
    const [saved] = readWikiContent(resourceStore).documents
    expect(saved).toMatchObject({ kind: 'document', contentType: 'text/plain', title: '纯文本', source })
    expect(resourceStore.getResource(saved.id)?.content).toEqual({ mimeType: 'text/plain', data: source })
    const article = host.querySelector('main article')!
    expect(article.textContent).toContain(source)
    expect(article.querySelector('pre, code, b, a')).toBeNull()
    expect(load).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
    unmount()
  }
})

test('新建草稿与当前页面编辑会话互不覆盖，且保留各自未保存标记', async () => {
  const { window, host, unmount } = await mountWikiUI([home, article], '#page=home')
  try {
    const editButton = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'edit')!
    await act(async () => editButton.click())
    const sourceField = host.querySelector<HTMLTextAreaElement>('textarea[name="source"]')!
    const formatField = host.querySelector<HTMLSelectElement>('select[name="format"]')!
    sourceField.value = '# Edited Home'
    formatField.value = 'text/mdx'
    await act(async () => {
      formatField.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    expect(host.querySelector('[data-document-id="home"]')?.getAttribute('data-dirty')).toBe('true')

    const cancelButton = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'cancel')!
    await act(async () => cancelButton.click())
    expect(host.querySelector('[data-document-id="home"]')?.getAttribute('data-dirty')).toBeNull()

    // 重新打开编辑并修改，再新建页面不应覆盖 home 的草稿
    await act(async () =>
      Array.from(host.querySelectorAll('button'))
        .find((b) => b.textContent === 'edit')!
        .click()
    )
    const homeSource = host.querySelector<HTMLTextAreaElement>('textarea[name="source"]')!
    const homeFormat = host.querySelector<HTMLSelectElement>('select[name="format"]')!
    homeSource.value = '# Kept Home Draft'
    homeFormat.value = 'text/mdx'
    await act(async () => {
      homeFormat.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    await act(async () => {
      const changed = new Promise<void>((resolve) =>
        window.addEventListener('hashchange', () => resolve(), { once: true })
      )
      window.location.hash = '#page=another-page'
      await changed
    })
    const newRootButton = host.querySelector<HTMLButtonElement>('button[aria-label="newRootPage"]')!
    await act(async () => newRootButton.click())
    expect(host.querySelector<HTMLInputElement>('input[name="title"]')?.value).toBe('')

    await act(async () => {
      const changed = new Promise<void>((resolve) =>
        window.addEventListener('hashchange', () => resolve(), { once: true })
      )
      window.location.hash = '#page=home'
      await changed
    })
    expect(host.querySelector<HTMLTextAreaElement>('textarea[name="source"]')?.value).toBe('# Kept Home Draft')
  } finally {
    unmount()
  }
})
