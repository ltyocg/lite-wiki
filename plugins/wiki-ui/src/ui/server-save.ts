import type { StoreItem, StorePersistence, StoreReader } from '@lite-wiki/core'
import { componentResourcePrefix, documentsBundleId, selectEditableWikiItems } from '@lite-wiki/wiki-domain/helpers'

export type ServerSaveStatus = 'saving' | 'saved' | 'failed' | 'conflict'

export type ServerSave = ReturnType<typeof startServerSave>

const strongWikiEtag = /^"[\x21\x23-\x7e]+"$/

/** One optimistic write queue for this UI session, including across hot remounts. */
export function startServerSave(options: {
  store: StoreReader & StorePersistence
  url: URL
  etag: string
  signal: AbortSignal
}) {
  const { store, url, signal } = options
  signal.throwIfAborted()
  if (!strongWikiEtag.test(options.etag)) throw new Error('Invalid server Wiki ETag.')
  const serialize = () => {
    const editable: StoreItem[] = []
    const documents = store.getBundle(documentsBundleId)
    if (documents && !documents.readonly) editable.push(documents)
    for (const record of store.listResources({ prefix: componentResourcePrefix })) {
      if (!record.readonly) editable.push(record)
    }
    return JSON.stringify(selectEditableWikiItems(editable))
  }
  let acknowledged = serialize()
  let latest = acknowledged
  let etag = options.etag
  let unconfirmed: string | undefined
  let status: ServerSaveStatus = 'saved'
  let inFlight = false
  let scheduled = false
  const listeners = new Set<() => void>()

  const setStatus = (next: ServerSaveStatus) => {
    if (status === next || signal.aborted) return
    status = next
    for (const listener of listeners) listener()
  }

  const schedule = () => {
    if (scheduled || inFlight || signal.aborted || status === 'conflict') return
    scheduled = true
    setStatus('saving')
    queueMicrotask(() => {
      scheduled = false
      if (!signal.aborted) void flush()
    })
  }

  const request = (init: RequestInit = {}): Promise<Response> =>
    fetch(url, {
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      ...init,
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)])
    })

  const flush = async (): Promise<void> => {
    inFlight = true
    try {
      if (unconfirmed !== undefined) {
        // A previous request may have reached SQLite even if its response did not reach us.
        const response = await request()
        const currentEtag = response.headers.get('ETag')
        if (!response.ok || !currentEtag || !strongWikiEtag.test(currentEtag))
          throw new Error('Cannot check the server Wiki version.')
        const current = await response.text()
        if (currentEtag !== etag) {
          if (current !== unconfirmed) {
            setStatus('conflict')
            return
          }
          etag = currentEtag
          acknowledged = unconfirmed
        }
        unconfirmed = undefined
      }
      if (latest !== acknowledged) {
        const sent = latest
        unconfirmed = sent
        const response = await request({
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'If-Match': etag },
          body: sent
        })
        const nextEtag = response.headers.get('ETag')
        if (response.status === 412) {
          setStatus('conflict')
          return
        }
        if (response.status !== 204 || !nextEtag || !strongWikiEtag.test(nextEtag))
          throw new Error('The server did not confirm the Wiki save.')
        acknowledged = sent
        etag = nextEtag
        unconfirmed = undefined
      }
    } catch {
      setStatus('failed')
      return
    } finally {
      inFlight = false
    }
    if (latest !== acknowledged) schedule()
    else setStatus('saved')
  }

  store.subscribe(
    ({ changes, bundleIds }) => {
      const relevant =
        bundleIds.includes(documentsBundleId) ||
        changes.some(({ id }) => id === documentsBundleId || id.startsWith(componentResourcePrefix))
      if (!relevant) return
      const changed = serialize()
      if (changed === latest) return
      latest = changed
      if (status !== 'failed') schedule()
    },
    { signal }
  )
  signal.addEventListener('abort', () => listeners.clear(), { once: true })

  return {
    getStatus: () => status,
    subscribe(listener: () => void): () => void {
      if (!signal.aborted) listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    retry() {
      if (status === 'failed') schedule()
    }
  }
}
