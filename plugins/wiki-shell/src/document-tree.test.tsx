// @vitest-environment jsdom

import { localization } from '@lite-wiki/core'
import type { LiteWikiDocument } from '@lite-wiki/wiki-domain/helpers'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { type DocumentDraft, DocumentTree } from './document-tree.tsx'

test('the document section preserves its branches and opens for navigation and new drafts', async () => {
  const i18n = localization.createInstance()
  const t = await i18n.init({
    lng: 'en',
    resources: { en: { translation: { newRootPage: 'New top-level document' } } }
  })

  const home: LiteWikiDocument = {
    id: 'home',
    title: 'Home',
    kind: 'document',
    contentType: 'text/markdown',
    parentId: null,
    slug: 'home',
    canonicalPath: 'home',
    source: '',
    createdAt: '',
    updatedAt: ''
  }
  const child: LiteWikiDocument = {
    ...home,
    id: 'child',
    title: 'Child',
    parentId: home.id,
    slug: 'child',
    canonicalPath: 'home/child'
  }
  const host = document.body
  const root = createRoot(host)
  const onCreate = vi.fn((parentId: string | null) => {
    render(home.id, { title: 'New document', parentId, move: vi.fn() })
  })
  const render = (current: string, draft?: DocumentDraft) => {
    root.render(
      <DocumentTree
        documents={[home, child]}
        current={current}
        ancestors={current === child.id ? [home] : []}
        draft={draft}
        onMove={() => undefined}
        onCreate={onCreate}
        t={t}
      />
    )
  }

  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
  HTMLElement.prototype.scrollIntoView = vi.fn()
  try {
    act(() => render(home.id))
    const heading = host.querySelector<HTMLButtonElement>('h2 button')!
    const homeToggle = host.querySelector<HTMLButtonElement>('[data-document-id="home"] button[aria-expanded]')!
    const childRow = '[data-document-id="child"] a'

    expect(heading.getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelector(childRow)?.textContent).toBe('Child')
    act(() => homeToggle.click())
    act(() => heading.click())
    expect(heading.getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('ul')).toBeNull()
    act(() => heading.click())
    expect(host.querySelector('[data-document-id="home"] button')?.getAttribute('aria-expanded')).toBe('false')

    act(() => heading.click())
    act(() => render(child.id))
    expect(heading.getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelector(childRow)?.getAttribute('aria-current')).toBe('page')

    act(() => heading.click())
    act(() => host.querySelector<HTMLButtonElement>('button[aria-label="New top-level document"]')!.click())
    expect(onCreate).toHaveBeenCalledWith(null)
    expect(heading.getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelector('[aria-current="true"]')?.textContent).toContain('New document')
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
    if (originalScrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView)
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  }
})
