import {readFile, stat} from 'node:fs/promises'
import {createServer, type IncomingMessage, type ServerResponse} from 'node:http'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const mimeTypes = new Map<string, string>([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
])

export type PreviewServerOptions = {
  distDir: string
  host?: string
  port?: number
  entryHtml?: string
  htmlInjector?: (html: string) => string
  onServer?: (server: import('node:http').Server) => void
}

export type PreviewServer = {
  close: () => Promise<void>
  host: string
  port: number
  entryUrl: string
}

export async function startPreviewServer(
  options: PreviewServerOptions
): Promise<PreviewServer> {
  const distDir = options.distDir
  const host = options.host ?? '127.0.0.1'
  const port = options.port ?? 4173
  const entryHtml = options.entryHtml ?? 'lite-wiki.html'
  const htmlInjector = options.htmlInjector

  const server = createServer((request, response) => {
    handleRequest(request, response, distDir, host, port, htmlInjector).catch((error) => {
      console.error(error)
      response.writeHead(500, {'Content-Type': 'text/plain; charset=utf-8'})
      response.end('Preview server error')
    })
  })

  await new Promise<void>((resolve) => server.listen(port, host, resolve))
  options.onServer?.(server)

  return {
    close: () =>
      new Promise<void>((resolve) => server.close(() => resolve())),
    host,
    port,
    entryUrl: `http://${host}:${port}/${entryHtml}`
  }
}

export async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  distDir: string,
  host: string,
  port: number,
  htmlInjector?: (html: string) => string
): Promise<void> {
  if (!request.url) {
    respondNotFound(response)
    return
  }

  const requestUrl = new URL(request.url, `http://${host}:${port}`)
  if (requestUrl.pathname === '/') {
    response.writeHead(302, {Location: '/lite-wiki.html'})
    response.end()
    return
  }

  const relativePath = decodeURIComponent(requestUrl.pathname).replace(/^\/+/, '')
  const filePath = path.resolve(distDir, relativePath)

  if (!filePath.startsWith(`${distDir}${path.sep}`) && filePath !== distDir) {
    respondNotFound(response)
    return
  }

  const fileStats = await stat(filePath).catch(() => null)
  if (!fileStats?.isFile()) {
    respondNotFound(response)
    return
  }

  let contents = await readFile(filePath)
  const extension = path.extname(filePath)
  if (extension === '.html' && htmlInjector) {
    contents = Buffer.from(htmlInjector(contents.toString('utf8')), 'utf8')
  }
  response.writeHead(200, {
    'Content-Type': mimeTypes.get(extension) ?? 'application/octet-stream',
    'Cache-Control': 'no-store',
  })
  response.end(contents)
}

function respondNotFound(response: ServerResponse): void {
  response.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'})
  response.end('Not found')
}

const isMain = import.meta.url === `file://${process.argv[1]}`
if (isMain) {
  const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist')
  const host = '127.0.0.1'
  const port = 4173
  const server = await startPreviewServer({distDir, host, port})
  console.log(`Preview available at ${server.entryUrl}`)
}
