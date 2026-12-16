import {
  createApplicationHtmlDocument,
  findHtmlStoreScript,
  type PluginResourceBundle,
  type Resource,
  ResourceStore,
  serverConnectionMetaName,
  type StoreItem
} from '@lite-wiki/core'
import { JSDOM } from 'jsdom'
import { once } from 'node:events'
import { existsSync, writeFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test, vi } from 'vitest'
import { maxEditableBytes, openWikiDatabase, type WikiDatabase } from './database.ts'
import { createWikiServer } from './http.ts'
import { createServerPage, readWikiSeed } from './wiki-html.ts'

const root = documentResource('1', 'Root', null)
const child = documentResource('2', 'Child', root.id)
const other = documentResource('3', 'Other', null)
const component: Resource = {
  id: '$:/components/Card.tsx',
  content: { mimeType: 'text/tsx', data: 'export default function Card() { return <p>Card</p> }' },
  fields: { title: 'Card.tsx', resourceType: 'component' }
}
const style: Resource = {
  id: '$:/components/Card.module.css',
  content: { mimeType: 'text/css', data: '.card {}' },
  fields: { title: 'Card.module.css', resourceType: 'style' }
}
const directory: Resource = {
  id: '$:/components/examples',
  content: { mimeType: 'text/plain', data: '' },
  fields: { title: 'examples', resourceType: 'directory' }
}
const image: Resource = {
  id: 'assets/imported.png',
  readonly: true,
  content: { mimeType: 'image/png', data: 'AA==' },
  fields: { resourceType: 'asset' }
}
const imported = [documents([other, root, child]), component, style, directory]
const defaultHtml = wikiHtml([ui('@lite-wiki/wiki-ui'), documents([documentResource('4', 'Seed', null)])])
const importHtml = wikiHtml(
  [ui('@example/old-ui'), ...imported, image],
  `<script>document.querySelector('script[type="application/json"]').textContent = '[]'</script>`
)

test('serves trusted application code alongside imported content, and exports a disconnected HTML', async () => {
  await withServer(async ({ origin, api, database, file }) => {
    const page = await fetch(origin)
    expect(page.status).toBe(200)
    const dom = new JSDOM(await page.text())
    try {
      const { document } = dom.window
      const locked = readStore(document)
      const marker = document.querySelector<HTMLMetaElement>(`meta[name="${serverConnectionMetaName}"]`)
      expect(marker).not.toBeNull()
      expect(locked.map(({ id }) => id)).toEqual(['$:/plugins/@lite-wiki/wiki-ui', image.id])
      expect(locked[1]).toEqual(image)
      const loaded = await fetch(api)
      const etag = loaded.headers.get('etag')
      expect(etag).toMatch(/^".+"$/)
      expect(await loaded.json()).toEqual(imported)
      marker!.content = etag!

      const fullStore = ResourceStore.fromSnapshot([...locked, ...imported])
      const offline = new JSDOM(createApplicationHtmlDocument(fullStore.exportItems(), 'Offline copy', [], document))
      try {
        expect(offline.window.document.querySelector(`meta[name="${serverConnectionMetaName}"]`)).toBeNull()
        expect(readWikiSeed(offline.serialize())).toEqual({ items: imported, assets: [image] })
      } finally {
        offline.window.close()
      }
    } finally {
      dom.window.close()
    }
    expect(() => openWikiDatabase(file, () => readWikiSeed(defaultHtml), true)).toThrow(/existing Wiki database/)
    expect(JSON.parse(database.read().json)).toEqual(imported)
  })
})

test('only one writer can commit a shared version; ordered content and images survive a fresh SQLite connection', async () => {
  await withServer(async ({ origin, api, database, file }) => {
    const { etag } = database.read()
    const proposals = [
      JSON.stringify([documents([root, child, other]), component, style, directory]),
      JSON.stringify([documents([root, other, child]), component, style, directory], null, 2)
    ]
    const writes = await Promise.all(proposals.map((body) => put(api, origin, etag, body)))
    expect(writes.map(({ status }) => status).sort()).toEqual([204, 412])
    const winner = writes.findIndex(({ status }) => status === 204)
    const saved = await fetch(api)
    expect(saved.headers.get('etag')).toBe(writes[winner].headers.get('etag'))
    expect(saved.headers.get('etag')).not.toBe(etag)
    expect(await saved.text()).toBe(proposals[winner])
    const seed = vi.fn(() => readWikiSeed(defaultHtml))
    const reopened = openWikiDatabase(file, seed)
    try {
      expect(seed).not.toHaveBeenCalled()
      expect(reopened.read()).toEqual(database.read())
      expect(reopened.assets).toEqual([image])
    } finally {
      reopened.close()
    }
  })
})

test('rejects missing preconditions, untrusted origins and hosts, and invalid or oversized snapshots without writing', async () => {
  await withServer(async ({ origin, api, database }) => {
    const before = database.read()
    const empty = '[]'
    expect((await put(api, origin, null, empty)).status).toBe(428)
    expect((await put(api, origin, '*', empty)).status).toBe(400)
    expect((await put(api, new URL('https://elsewhere.example'), before.etag, empty)).status).toBe(403)
    expect((await fetch(api, { method: 'PUT' })).status).toBe(403)
    expect(await rawStatus(api, { Host: 'elsewhere.example', 'X-Forwarded-Host': origin.host })).toBe(403)
    expect((await fetch(api, { method: 'OPTIONS' })).headers.has('access-control-allow-origin')).toBe(false)
    expect((await put(api, origin, before.etag, empty, 'text/plain')).status).toBe(415)

    for (const body of [
      '[',
      JSON.stringify([image]),
      JSON.stringify([ui('@lite-wiki/wiki-ui')]),
      JSON.stringify([documents([child])]),
      JSON.stringify([{ ...documents([root]), moduleAliases: { impostor: root.id } }]),
      JSON.stringify([{ ...component, fields: { ...component.fields, title: 'Wrong.tsx' } }])
    ])
      expect((await put(api, origin, before.etag, body)).status).toBe(400)

    expect(
      await rawStatus(
        api,
        {
          Origin: origin.origin,
          'If-Match': before.etag,
          'Content-Type': 'application/json',
          'Transfer-Encoding': 'chunked'
        },
        Buffer.alloc(maxEditableBytes + 1, 32)
      )
    ).toBe(413)
    expect(database.read()).toEqual(before)
  })
})

test('invalid HTML or content cannot initialize a database', async () => {
  await withDataFile(async (file) => {
    expect(() => openWikiDatabase(file, () => readWikiSeed('<h1>Not a Wiki</h1>'), true)).toThrow(/standalone/)
    expect(() => openWikiDatabase(file, () => readWikiSeed(wikiHtml([documents([child])])), true)).toThrow(/parentId/)
    const badAssetPath: Resource = { ...image, id: 'assets/../escape.png' }
    expect(() => openWikiDatabase(file, () => ({ items: [], assets: [badAssetPath] }))).toThrow(/Invalid Wiki image/)
    const nonCanonicalBase64: Resource = { ...image, content: { ...image.content, data: 'AB==' } }
    expect(() => openWikiDatabase(file, () => ({ items: [], assets: [nonCanonicalBase64] }))).toThrow(
      /Invalid Wiki image/
    )
    const database = openWikiDatabase(file, () => readWikiSeed(defaultHtml))
    try {
      expect(database.startingItems).toEqual([documents([documentResource('4', 'Seed', null)])])
    } finally {
      database.close()
    }
  })
})

test('initialization does not replace a file created while the seed is being read', async () => {
  await withDataFile(async (file) => {
    expect(() =>
      openWikiDatabase(file, () => {
        writeFileSync(file, 'already here')
        return readWikiSeed(defaultHtml)
      })
    ).toThrow(/EEXIST/)
    expect(await readFile(file, 'utf8')).toBe('already here')
  })
})

test('a failed initialization removes the placeholder database file', async () => {
  await withDataFile(async (file) => {
    const corruptAsset: Resource = {
      id: 'assets/broken.png',
      readonly: true,
      content: { mimeType: 'image/png', data: 'not base64' },
      fields: { resourceType: 'asset' }
    }
    expect(() => openWikiDatabase(file, () => ({ items: [], assets: [corruptAsset] }))).toThrow(/Invalid Wiki image/)
    expect(existsSync(file)).toBe(false)
  })
})

async function withDataFile(run: (file: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(path.join(tmpdir(), 'lite-wiki-server-'))
  const file = path.join(directory, 'wiki.sqlite')
  try {
    await run(file)
  } finally {
    await rm(file, { force: true })
    await rmdir(directory)
  }
}

async function withServer(
  use: (options: { origin: URL; api: URL; file: string; database: WikiDatabase }) => Promise<void>
) {
  await withDataFile(async (file) => {
    const origin = new URL('http://127.0.0.1')
    const database = openWikiDatabase(file, () => readWikiSeed(importHtml), true)
    const page = createServerPage(defaultHtml, database.assets, database.startingItems)
    const server = createWikiServer({ origin, page, database })
    try {
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      origin.port = String((server.address() as AddressInfo).port)
      await use({ origin, api: new URL('/api/v1/wiki', origin), file, database })
    } finally {
      await new Promise<void>((done) => server.close(() => done()))
      database.close()
    }
  })
}

function put(api: URL, origin: URL, tag: string | null, body: string, contentType = 'application/json') {
  const headers = new Headers({ Origin: origin.origin, 'Content-Type': contentType })
  if (tag !== null) headers.set('If-Match', tag)
  return fetch(api, { method: 'PUT', headers, body })
}

function rawStatus(api: URL, headers: Record<string, string>, body?: Buffer): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(api, { method: body ? 'PUT' : 'GET', headers }, (response) => {
      response.resume()
      response.once('end', () => resolve(response.statusCode))
      response.once('error', reject)
    })
    request.once('error', reject)
    request.end(body)
  })
}

function documentResource(id: string, title: string, parentId: string | null): Resource {
  return {
    id: id.padStart(22, '0'),
    content: { mimeType: 'text/markdown', data: `# ${title}\n\n</script> 与正文` },
    fields: { resourceType: 'document', title, slug: title.toLowerCase(), parentId }
  }
}

function documents(entries: Resource[]): StoreItem {
  return { id: '$:/documents', bundleType: 'documents', entries }
}

function ui(id: string): PluginResourceBundle {
  const root = `$:/plugins/${id}`
  const ui = `${root}/ui.js`
  return {
    id: root,
    readonly: true,
    bundleType: 'plugin',
    enabled: true,
    title: id,
    manifest: { id, version: '0.1.0', pluginDependencies: [], ui },
    entries: [{ id: ui, readonly: true, content: { mimeType: 'application/javascript', data: '' }, fields: {} }]
  }
}

function wikiHtml(items: StoreItem[], extra = ''): string {
  return `<!doctype html><html><head><title>Wiki</title></head><body>
    <script type="application/json" data-lite-wiki="store">${JSON.stringify(items).replaceAll('<', '\\u003C')}</script>
    <script type="module" data-lite-wiki="bootstrap"></script>${extra}
  </body></html>`
}

function readStore(document: Document): StoreItem[] {
  return JSON.parse(findHtmlStoreScript(document)!.textContent!)
}
