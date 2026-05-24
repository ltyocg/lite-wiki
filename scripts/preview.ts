import {readFile, stat} from 'node:fs/promises'
import {createServer, type IncomingMessage, type ServerResponse} from 'node:http'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist')
const host = '127.0.0.1'
const port = 4173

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

createServer(async (request: IncomingMessage, response: ServerResponse) => {
  try {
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

    const contents = await readFile(filePath)
    const extension = path.extname(filePath)
    response.writeHead(200, {
      'Content-Type': mimeTypes.get(extension) ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    })
    response.end(contents)
  } catch (error) {
    console.error(error)
    response.writeHead(500, {'Content-Type': 'text/plain; charset=utf-8'})
    response.end('Preview server error')
  }
}).listen(port, host, () => {
  console.log(`Preview available at http://${host}:${port}/lite-wiki.html`)
})

function respondNotFound(response: ServerResponse): void {
  response.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'})
  response.end('Not found')
}
