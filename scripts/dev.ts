import {createHash} from 'node:crypto'
import {watch as watchFs} from 'node:fs/promises'
import type {IncomingMessage, Server} from 'node:http'
import type {Socket} from 'node:net'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {buildLiteWiki} from './lib/build-lite-wiki.ts'
import {startPreviewServer} from './preview.ts'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(rootDir, 'dist')
const host = '127.0.0.1'
const port = 5173

const reloadClients = new Set<Socket>()

const reloadClientScript = `
<script>
(function () {
  const ws = new WebSocket((location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + '/__live_reload__');
  ws.onmessage = function () { location.reload(); };
  ws.onclose = function () { setTimeout(function () { location.reload(); }, 1000); };
})();
</script>
`

const htmlInjector = (html: string) => html.replace('</body>', `${reloadClientScript}\n</body>`)

const onServer = (server: Server) => {
  server.on('upgrade', (request: IncomingMessage, socket: Socket) => {
    if (request.url !== '/__live_reload__') {
      socket.destroy()
      return
    }
    upgradeWebSocket(request, socket)
  })
}

function upgradeWebSocket(request: IncomingMessage, socket: Socket) {
  const key = request.headers['sec-websocket-key']
  if (typeof key !== 'string') {
    socket.destroy()
    return
  }
  const accept = createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64')
  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      '',
    ].join('\r\n')
  )
  reloadClients.add(socket)
  socket.on('close', () => reloadClients.delete(socket))
  socket.on('error', () => reloadClients.delete(socket))
}

function broadcastReload() {
  // Minimal WebSocket text frame: 0x81 (FIN + text) + 0x07 (unmasked, length 7) + "reload"
  const payload = Buffer.from('reload')
  const frame = Buffer.concat([Buffer.from([0x81, payload.length]), payload])
  for (const socket of reloadClients) {
    if (!socket.writable) continue
    socket.write(frame)
  }
}

const firstResult = await buildLiteWiki({
  mode: 'development',
  rootDir,
  watch: true,
  onRebuild: (result) => {
    console.log(`重新构建完成: ${result.componentCount} 个组件 (${Math.round(result.durationMs)}ms)`)
  },
  onError: (error) => {
    console.error('重新构建失败:', error instanceof Error ? error.message : error)
  },
})
console.log(`初次构建完成: ${firstResult.componentCount} 个组件 (${Math.round(firstResult.durationMs)}ms)`)

const server = await startPreviewServer({distDir, host, port, htmlInjector, onServer})
console.log(`开发服务器已启动: ${server.entryUrl}`)

const watcher = watchFs(distDir)
void (async () => {
  for await (const event of watcher) {
    if (event.filename === 'lite-wiki.html') {
      broadcastReload()
    }
  }
})()
