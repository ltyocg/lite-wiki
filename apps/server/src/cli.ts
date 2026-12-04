import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { openWikiDatabase } from './database.ts'
import { createWikiServer } from './http.ts'
import { createServerPage, readHtmlFile, readWikiSeed } from './wiki-html.ts'

const host = '127.0.0.1'
const appBuild = new URL('../../../dist/lite-wiki.html', import.meta.url)

try {
  await main()
} catch (error) {
  process.exitCode = 1
  console.error('LiteWiki 启动失败：', error instanceof Error ? error.message : String(error))
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      'data-dir': { type: 'string' },
      'import-html': { type: 'string' },
      port: { type: 'string', default: '8080' },
      origin: { type: 'string' },
      help: { type: 'boolean', short: 'h' }
    }
  })
  if (values.help) {
    console.log('pnpm serve --data-dir <目录> [--port 8080] [--origin https://wiki.example.com] [--import-html <文件>]')
    return
  }
  const dataDirOption = values['data-dir']
  if (!dataDirOption?.trim()) throw new Error('请用 --data-dir 指定持久化目录。')
  const port = Number(values.port)
  if (!/^\d+$/.test(values.port) || port < 1 || port > 65535) throw new Error('--port 必须是 1 到 65535 的整数。')
  const local = `http://${host}:${port}`
  const origin = new URL(values.origin ?? local)
  if (
    (origin.protocol !== 'https:' && origin.origin !== new URL(local).origin) ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password
  )
    throw new Error('--origin 必须是完整的 HTTPS 源地址，不带路径、查询或凭证。')

  let html: string
  try {
    html = readHtmlFile(appBuild)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('找不到默认构建产物。请先执行 pnpm build。')
    throw error
  }
  const dataDir = path.resolve(dataDirOption)
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const importFile = values['import-html']
  const database = openWikiDatabase(
    path.join(dataDir, 'wiki.sqlite'),
    () => readWikiSeed(importFile === undefined ? html : readHtmlFile(importFile)),
    importFile !== undefined
  )
  try {
    const page = createServerPage(html, database.assets, database.startingItems)
    const server = createWikiServer({ origin, page, database })
    server.listen(port, host)
    await once(server, 'listening')
    const stop = () => server.close()
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    server.once('close', () => {
      process.removeListener('SIGINT', stop)
      process.removeListener('SIGTERM', stop)
      database.close()
    })
    console.log(`LiteWiki 已监听 ${local}（访问地址：${origin.origin}）`)
  } catch (error) {
    database.close()
    throw error
  }
}
