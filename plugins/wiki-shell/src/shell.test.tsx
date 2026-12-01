import { type ApplicationHost, localization, type Resource, ResourceStore } from '@lite-wiki/core'
import { documentsBundle } from '@lite-wiki/wiki-domain/helpers'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { Shell } from './shell.tsx'

const article: Resource = {
  id: 'another-page',
  content: { mimeType: 'text/markdown', data: '' },
  fields: { resourceType: 'document', parentId: null, slug: 'another-page', title: 'Another page' }
}
const home: Resource = {
  ...article,
  id: 'system-home',
  fields: { ...article.fields, slug: 'system-home', title: 'System home', system: true }
}

test.each([
  { name: 'jumps to the system home', entries: [article, home], homeHash: '#page=system-home' },
  { name: 'clears the hash in an empty wiki', entries: [], homeHash: '' }
])('an unknown page hash $name', async ({ entries, homeHash }) => {
  const i18n = localization.createInstance()
  await i18n.init({ lng: 'en' })
  const { window } = new JSDOM('', { url: 'file:///lite-wiki.html#page=123&section=old-heading' })
  vi.stubGlobal('window', window)
  vi.stubGlobal('document', window.document)
  vi.stubGlobal('Document', window.Document)
  vi.stubGlobal('AbortController', window.AbortController)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  window.scrollTo = vi.fn()

  const resourceStore = new ResourceStore([{ ...documentsBundle, entries }])
  const application = { document: window.document, resourceStore, localization: i18n } as ApplicationHost
  const host = window.document.body
  const root = createRoot(host)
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
    await act(async () => {
      root.render(<Shell application={application} load={vi.fn()} initialPending={false} onPendingChange={vi.fn()}/>)
    })
    expect(window.location.hash).toBe(homeHash)
    expect(window.history.length).toBe(1)

    if (!homeHash) {
      expect(host.querySelector('main h1')?.textContent).toBe('LiteWiki')
      expect(host.querySelector('main button')?.textContent).toBe('newPage')
      return
    }

    expect(renderedPage()).toBe('System home')
    await navigate('#page=another-page&section=heading')
    expect(renderedPage()).toBe('Another page')
    expect(window.location.hash).toBe('#page=another-page&section=heading')

    await navigate('#page=missing&section=old-heading')
    expect(renderedPage()).toBe('System home')
    expect(window.location.hash).toBe(homeHash)
    expect(window.history.length).toBe(3)
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
    window.close()
  }
})
