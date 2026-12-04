import { ResourceStore } from '@lite-wiki/core'
import { afterEach, expect, test, vi } from 'vitest'
import { startServerSave } from './server-save.ts'

const componentId = '$:/components/Panel.tsx'
const version = '"initial"'

function setup() {
  const store = new ResourceStore([])
  const controller = new AbortController()
  const fetchWiki = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchWiki)
  const save = startServerSave({
    store,
    url: new URL('https://wiki.example.com/api/v1/wiki'),
    etag: version,
    signal: controller.signal
  })
  return {
    store,
    fetchWiki,
    save,
    edit(data: string) {
      store.writeResource(componentId, {
        content: { data, mimeType: 'text/tsx' },
        fields: { resourceType: 'component', title: 'Panel.tsx' }
      })
    },
    abort: () => controller.abort()
  }
}

afterEach(() => vi.unstubAllGlobals())

test('serializes writes, sends only editable items, and waits for the latest confirmation', async () => {
  const { save, store, fetchWiki, edit, abort } = setup()
  const first = Promise.withResolvers<Response>()
  const second = Promise.withResolvers<Response>()
  fetchWiki.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  try {
    expect(save.getStatus()).toBe('saved')
    store.writeResource('local-extra', { content: { data: 'not synced', mimeType: 'text/plain' }, fields: {} })
    await Promise.resolve()
    expect(fetchWiki).not.toHaveBeenCalled()
    edit('first contents')
    await vi.waitFor(() => expect(fetchWiki).toHaveBeenCalledTimes(1))
    expect(save.getStatus()).toBe('saving')
    edit('in-between contents')
    edit('latest contents')
    await Promise.resolve()
    expect(fetchWiki).toHaveBeenCalledTimes(1)
    expect(fetchWiki.mock.calls[0]?.[1]).toMatchObject({ method: 'PUT', headers: { 'If-Match': version } })
    expect(JSON.parse(String(fetchWiki.mock.calls[0]?.[1]?.body))).toMatchObject([
      { id: componentId, content: { data: 'first contents' } }
    ])
    first.resolve(saved('"second"'))
    await vi.waitFor(() => expect(fetchWiki).toHaveBeenCalledTimes(2))
    expect(fetchWiki.mock.calls[1]?.[1]).toMatchObject({ method: 'PUT', headers: { 'If-Match': '"second"' } })
    expect(String(fetchWiki.mock.calls[1]?.[1]?.body)).toContain('latest contents')
    expect(save.getStatus()).toBe('saving')
    second.resolve(saved('"third"'))
    await vi.waitFor(() => expect(save.getStatus()).toBe('saved'))
  } finally {
    abort()
  }
})

test.each(['same base', 'ack lost', 'different update'])(
  'retry after a failed PUT with server state: %s',
  async (result) => {
    const { save, store, fetchWiki, edit, abort } = setup()
    fetchWiki.mockRejectedValueOnce(new TypeError('connection lost'))
    try {
      edit('possibly written')
      await vi.waitFor(() => expect(save.getStatus()).toBe('failed'))
      const lastBody = String(fetchWiki.mock.calls[0]?.[1]?.body)
      edit('new local edit')
      await Promise.resolve()
      expect(fetchWiki).toHaveBeenCalledTimes(1)
      const serverEtag = result === 'same base' ? version : '"new"'
      fetchWiki
        .mockResolvedValueOnce(new Response(result === 'ack lost' ? lastBody : '[]', { headers: { ETag: serverEtag } }))
        .mockResolvedValueOnce(saved('"last"'))
      save.retry()
      if (result === 'different update') {
        await vi.waitFor(() => expect(save.getStatus()).toBe('conflict'))
        expect(fetchWiki).toHaveBeenCalledTimes(2)
      } else {
        await vi.waitFor(() => expect(save.getStatus()).toBe('saved'))
        expect(fetchWiki.mock.calls[2]?.[1]).toMatchObject({ method: 'PUT', headers: { 'If-Match': serverEtag } })
        expect(String(fetchWiki.mock.calls[2]?.[1]?.body)).toContain('new local edit')
      }
      expect(store.getResource(componentId)?.content.data).toBe('new local edit')
    } finally {
      abort()
    }
  }
)

test('a stale version pauses all further writes without reverting local edits', async () => {
  const { save, store, fetchWiki, edit, abort } = setup()
  fetchWiki.mockResolvedValueOnce(new Response(null, { status: 412 }))
  try {
    edit('stale edit')
    await vi.waitFor(() => expect(save.getStatus()).toBe('conflict'))
    edit('still editable')
    save.retry()
    await Promise.resolve()
    expect(fetchWiki).toHaveBeenCalledTimes(1)
    expect(store.getResource(componentId)?.content.data).toBe('still editable')
  } finally {
    abort()
  }
})

function saved(etag: string): Response {
  return new Response(null, { status: 204, headers: { ETag: etag } })
}
