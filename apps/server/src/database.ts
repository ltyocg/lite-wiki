import { validateEditableWikiItems } from '@lite-wiki/wiki-domain/helpers'
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { validateWikiAssets, type WikiSeed } from './wiki-html.ts'

export const maxEditableBytes = 16 * 1024 * 1024

export type WikiDatabase = ReturnType<typeof openWikiDatabase>

export function openWikiDatabase(file: string, seed: () => WikiSeed, importing = false) {
  const exists = existsSync(file)
  if (exists && importing) throw new Error('Cannot import into an existing Wiki database. Choose a new data directory.')
  const initial = exists ? undefined : seed()
  const initialJson = initial && JSON.stringify(initial.items)
  if (initialJson && Buffer.byteLength(initialJson) > maxEditableBytes)
    throw new Error('The initial editable Wiki snapshot exceeds 16 MiB.')
  // Reserve a new file exclusively so a concurrent initializer cannot write into an existing database.
  if (initial) closeSync(openSync(file, 'wx', 0o600))

  const database = new DatabaseSync(file, { timeout: 5_000 })
  try {
    if (initial && initialJson !== undefined) {
      database.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE wiki_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          etag TEXT NOT NULL,
          editable_json TEXT NOT NULL,
          assets_json TEXT NOT NULL
        ) STRICT;
      `)
      database
        .prepare('INSERT INTO wiki_state VALUES (1, ?, ?, ?)')
        .run(newEtag(), initialJson, JSON.stringify(initial.assets))
      database.exec('PRAGMA user_version = 1; COMMIT;')
    }
    if (database.prepare('PRAGMA user_version').get()?.user_version !== 1)
      throw new Error('Unsupported Wiki database. The existing file was not replaced.')
    const select = database.prepare('SELECT etag, editable_json FROM wiki_state WHERE id = 1')
    const update = database.prepare('UPDATE wiki_state SET etag = ?, editable_json = ? WHERE id = 1 AND etag = ?')
    const read = () => {
      const row = select.get()
      if (typeof row?.etag !== 'string' || typeof row.editable_json !== 'string')
        throw new Error('Wiki database has no saved snapshot.')
      return { etag: row.etag, json: row.editable_json }
    }
    const assetsJson = database.prepare('SELECT assets_json FROM wiki_state WHERE id = 1').get()?.assets_json
    if (typeof assetsJson !== 'string') throw new Error('Wiki database has no image snapshot.')
    return {
      startingItems: validateEditableWikiItems(JSON.parse(read().json)),
      assets: validateWikiAssets(JSON.parse(assetsJson)),
      read,
      write(expectedEtag: string, json: string): string | null {
        // Keep the exact validated JSON so the strong validator also describes the GET representation.
        const etag = newEtag()
        return update.run(etag, json, expectedEtag).changes === 1 ? etag : null
      },
      close: () => database.close()
    }
  } catch (error) {
    database.close()
    throw error
  }
}

function newEtag(): string {
  return `"${randomUUID()}"`
}
