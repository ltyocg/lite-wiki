import { RuntimeModuleLoader, systemMainPath } from '@lite-wiki/runtime'
import { getRuntimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { JSDOM } from 'jsdom'
import { afterEach, expect, test, vi } from 'vitest'
import { bootstrap } from './bootstrap.ts'
import { selectSnapshotSource } from './snapshot-source.ts'

const resource = (id: string, data = '') => ({ id, content: { mimeType: 'application/javascript', data } })
const remote = { id: 'content', bundleType: 'documents', entries: [resource('remote-text')] }

function setup(url: string, connected: boolean) {
  const dom = new JSDOM('', { url })
  const { document } = dom.window
  const marker = document.createElement('meta')
  marker.name = 'lite-wiki-server'
  if (connected) document.head.append(marker)
  const store = document.createElement('script')
  store.type = 'application/json'
  store.dataset.liteWiki = 'store'
  const embedded = [{ id: '$:/core', bundleType: 'core', entries: [resource(systemMainPath)] }]
  store.textContent = JSON.stringify(embedded)
  document.body.append(store)
  const start = vi.fn()
  const init = vi.spyOn(getRuntimeInitializationApi(), 'set').mockImplementation(() => {})
  const load = vi.spyOn(RuntimeModuleLoader.prototype, 'import').mockResolvedValue({ default: start })
  const loadPage = () => bootstrap(document, selectSnapshotSource(document))
  return { dom, marker, embedded, loadPage, init, load, start }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test.each([
  ['https://wiki.test/', false],
  ['file:///wiki.html', true]
] as const)('无连接的 %s（标记：%s）只读取内嵌快照', async (url, connected) => {
  const fixture = setup(url, connected)
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  try {
    await fixture.loadPage()
    expect(fetch).not.toHaveBeenCalled()
    expect(fixture.init.mock.calls[0][0]).toEqual(fixture.embedded)
    expect(fixture.start).toHaveBeenCalledOnce()
    expect(fixture.marker.content).toBe('')
  } finally {
    fixture.dom.window.close()
  }
})

test('只请求一次，等待在线快照后才发布含全部资源的目录并启动 Core', async () => {
  const fixture = setup('https://wiki.test/path', true)
  const response = Promise.withResolvers<Response>()
  const fetch = vi.fn(() => response.promise)
  vi.stubGlobal('fetch', fetch)
  try {
    const starting = fixture.loadPage()
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      new URL('https://wiki.test/api/v1/wiki'),
      expect.objectContaining({
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        signal: expect.any(AbortSignal)
      })
    )
    expect(fixture.init).not.toHaveBeenCalled()
    expect(fixture.load).not.toHaveBeenCalled()
    response.resolve(new Response(JSON.stringify([remote]), { headers: { ETag: '"etag-1"' } }))
    await starting
    expect(fixture.marker.content).toBe('"etag-1"')
    expect(fixture.init).toHaveBeenCalledOnce()
    expect(fixture.init.mock.calls[0][0]).toEqual([...fixture.embedded, remote])
    expect(fixture.init.mock.calls[0][1].read('remote-text')).toEqual(remote.entries[0])
    expect(fixture.start).toHaveBeenCalledOnce()
  } finally {
    fixture.dom.window.close()
  }
})

test.each([
  { name: '异常状态', body: '[]', status: 503, etag: '"v1"', message: /503/ },
  { name: '缺少 ETag', body: '[]', message: /ETag/ },
  { name: '弱 ETag', body: '[]', etag: 'W/"v1"', message: /ETag/ },
  { name: '多个 ETag', body: '[]', etag: '"a", "b"', message: /ETag/ },
  { name: '不是数组', body: '{}', etag: '"v1"', message: /snapshot/ },
  { name: '资源形状错误', body: '[{"id":"invalid"}]', etag: '"v1"', message: /snapshot/ },
  { name: '尝试替换系统资源', body: JSON.stringify([resource(systemMainPath)]), etag: '"v1"', message: /snapshot/ },
  { name: '重复物理 ID', body: JSON.stringify([remote, remote]), etag: '"v1"', message: /snapshot/ }
])('$name 不发布桥接或回退种子', async ({ body, status, etag, message }) => {
  const fixture = setup('https://wiki.test/', true)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status, headers: etag ? { ETag: etag } : {} })))
  try {
    await expect(fixture.loadPage()).rejects.toThrow(message)
    expect(fixture.marker.content).toBe('')
    expect(fixture.init).not.toHaveBeenCalled()
    expect(fixture.load).not.toHaveBeenCalled()
  } finally {
    fixture.dom.window.close()
  }
})

test('超时中止快照请求，不导入 Core', async () => {
  const fixture = setup('https://wiki.test/', true)
  const timer = new AbortController()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal)
  const fetch = vi.fn(
    (_url: URL, { signal }: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
  )
  vi.stubGlobal('fetch', fetch)
  try {
    const starting = fixture.loadPage()
    timer.abort(new DOMException('Request timed out', 'TimeoutError'))
    await expect(starting).rejects.toMatchObject({ name: 'TimeoutError' })
    expect(timeout).toHaveBeenCalledExactlyOnceWith(30_000)
    expect(fixture.init).not.toHaveBeenCalled()
    expect(fixture.load).not.toHaveBeenCalled()
  } finally {
    fixture.dom.window.close()
  }
})
