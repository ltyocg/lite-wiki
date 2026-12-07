import { validateEditableWikiItems } from '@lite-wiki/wiki-domain/helpers'
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, linkSync, openSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { validateWikiAssets, type WikiSeed } from './wiki-html.ts'

export const maxEditableBytes = 16 * 1024 * 1024

export type WikiDatabase = ReturnType<typeof openWikiDatabase>

export function openWikiDatabase(file: string, seed: () => WikiSeed, importing = false) {
  const exists = existsSync(file)
  if (exists && importing) throw new Error('Cannot import into an existing Wiki database. Choose a new data directory.')
  const initial = exists ? undefined : seed()
  const startingItems = initial ? validateEditableWikiItems(initial.items) : undefined
  const initialAssets = initial ? validateWikiAssets(initial.assets) : undefined
  const initialJson = startingItems && JSON.stringify(startingItems)
  if (initialJson && Buffer.byteLength(initialJson) > maxEditableBytes)
    throw new Error('The initial editable Wiki snapshot exceeds 16 MiB.')

  if (initial && initialJson !== undefined && initialAssets !== undefined) {
    const tempFile = `${file}.${process.pid}.${randomUUID()}.tmp`
    closeSync(openSync(tempFile, 'wx', 0o600))
    let tempDatabase: DatabaseSync | undefined
    try {
      tempDatabase = new DatabaseSync(tempFile, { timeout: 5_000 })
      tempDatabase.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE wiki_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          etag TEXT NOT NULL,
          editable_json TEXT NOT NULL,
          assets_json TEXT NOT NULL
        ) STRICT;
      `)
      tempDatabase
        .prepare('INSERT INTO wiki_state VALUES (1, ?, ?, ?)')
        .run(newEtag(), initialJson, JSON.stringify(initialAssets))
      tempDatabase.exec('PRAGMA user_version = 1; COMMIT;')
      tempDatabase.close()
      tempDatabase = undefined
      // 原子链接目标文件，避免出现未建表的 0 字节文件窗口，同时保留 EEXIST 互斥检测。
      linkSync(tempFile, file)
    } finally {
      tempDatabase?.close()
      rmSync(tempFile, { force: true })
    }
  }

  let database: DatabaseSync | undefined
  try {
    const db = (database = new DatabaseSync(file, { timeout: 5_000 }))
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
    if (db.prepare('PRAGMA user_version').get()?.user_version !== 1)
      throw new Error('Unsupported Wiki database. The existing file was not replaced.')
    const select = db.prepare('SELECT etag, editable_json FROM wiki_state WHERE id = 1')
    const update = db.prepare('UPDATE wiki_state SET etag = ?, editable_json = ? WHERE id = 1 AND etag = ?')
    const read = () => {
      const row = select.get()
      if (typeof row?.etag !== 'string' || typeof row.editable_json !== 'string')
        throw new Error('Wiki database has no saved snapshot.')
      return { etag: row.etag, json: row.editable_json }
    }
    const assetsJson = initialAssets
      ? undefined
      : db.prepare('SELECT assets_json FROM wiki_state WHERE id = 1').get()?.assets_json
    if (!initialAssets && typeof assetsJson !== 'string') throw new Error('Wiki database has no image snapshot.')
    return {
      startingItems: startingItems ?? validateEditableWikiItems(JSON.parse(read().json)),
      assets: initialAssets ?? validateWikiAssets(JSON.parse(assetsJson as string)),
      read,
      write(expectedEtag: string, json: string): string | null {
        // Keep the exact validated JSON so the strong validator also describes the GET representation.
        const etag = newEtag()
        return update.run(etag, json, expectedEtag).changes === 1 ? etag : null
      },
      close() {
        try {
          db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
        } catch {
          // 关闭阶段尽力截断 WAL，失败仍继续释放连接句柄。
        }
        db.close()
      }
    }
  } catch (error) {
    database?.close()
    throw error
  }
}

function newEtag(): string {
  return `"${randomUUID()}"`
}
