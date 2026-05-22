import {type FSWatcher, watch} from 'node:fs'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import {buildLiteWiki, formatBuildError} from './lib/build-lite-wiki.ts'

const rootDir = process.cwd()
const outputFile = path.join(rootDir, 'dist', 'lite-wiki.html')
const host = process.env.HOST ?? '127.0.0.1'
const port = readPort(process.env.PORT)

type DevState = {
  error: string | null
  lastDurationMs: number
  lastOutputFile: string | null
  status: 'building' | 'error' | 'idle' | 'success'
  version: number
}

const state: DevState = {
  error: null,
  lastDurationMs: 0,
  lastOutputFile: null,
  status: 'idle',
  version: 0,
}

const clients = new Set<http.ServerResponse>()
const changeTokens = new Map<string, string>()
const watchers: FSWatcher[] = []
let buildTimer: NodeJS.Timeout | null = null
let building = false
let pendingBuild = false

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? `${host}:${port}`}`)

    if (url.pathname === '/__lite-wiki/live') {
      handleLiveReloadRequest(response)
      return
    }

    if (url.pathname === '/favicon.ico') {
      response.writeHead(204)
      response.end()
      return
    }

    if (url.pathname === '/' || url.pathname === '/lite-wiki.html') {
      const html = await readDevHtml()
      response.writeHead(200, {
        'Cache-Control': 'no-store',
        'Content-Type': 'text/html; charset=utf-8',
      })
      response.end(html)
      return
    }

    response.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'})
    response.end('Not Found')
  } catch (error) {
    response.writeHead(500, {'Content-Type': 'text/plain; charset=utf-8'})
    response.end(formatBuildError(error))
  }
})

await rebuild('initial')
setupWatchers()

server.listen(port, host, () => {
  console.log(`dev server ready: http://${host}:${port}`)
  if (state.lastOutputFile) {
    console.log(`serving: ${state.lastOutputFile}`)
  }
})

registerShutdownHandlers()

function setupWatchers() {
  const targets = [
    {path: path.join(rootDir, 'src'), recursive: true},
    {path: path.join(rootDir, 'boot'), recursive: true},
    {path: path.join(rootDir, 'scripts'), recursive: true},
    {path: path.join(rootDir, 'package.json'), recursive: false},
    {path: path.join(rootDir, 'tsconfig.json'), recursive: false},
  ]

  for (const target of targets) {
    watchers.push(watch(target.path, {recursive: target.recursive}, (eventType, fileName) => {
      const changedFile = target.recursive && typeof fileName === 'string' && fileName !== ''
        ? path.join(target.path, fileName)
        : target.path

      void handleWatchEvent(changedFile, `${eventType}:${path.relative(rootDir, changedFile)}`)
    }))
  }
}

async function handleWatchEvent(changedFile: string, reason: string) {
  if (shouldIgnorePath(changedFile)) {
    return
  }

  if (!await hasMeaningfulChange(changedFile)) {
    return
  }

  scheduleRebuild(reason)
}

function scheduleRebuild(reason: string) {
  if (buildTimer) {
    clearTimeout(buildTimer)
  }

  buildTimer = setTimeout(() => {
    buildTimer = null
    void rebuild(reason)
  }, 80)
}

async function rebuild(reason: string) {
  if (building) {
    pendingBuild = true
    return
  }

  building = true

  do {
    pendingBuild = false
    state.status = 'building'

    try {
      const result = await buildLiteWiki({mode: 'development', rootDir})
      state.error = null
      state.lastDurationMs = result.durationMs
      state.lastOutputFile = result.outputFile
      state.status = 'success'
      state.version += 1
      console.log(`[dev] built in ${Math.round(result.durationMs)}ms (${reason})`)
      broadcast('built', {
        durationMs: Math.round(result.durationMs),
        outputFile: result.outputFile,
        version: state.version,
      })
    } catch (error) {
      state.error = formatBuildError(error)
      state.status = 'error'
      console.error('[dev] build failed')
      console.error(state.error)
      broadcast('build-error', {message: state.error})
    }
  } while (pendingBuild)

  building = false
}

function handleLiveReloadRequest(response: http.ServerResponse) {
  response.writeHead(200, {
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'Content-Type': 'text/event-stream',
  })
  response.write(`event: sync\ndata: ${JSON.stringify({
    error: state.error,
    status: state.status,
    version: state.version,
  })}\n\n`)
  clients.add(response)

  requestSocketCleanup(response)
}

function requestSocketCleanup(response: http.ServerResponse) {
  response.on('close', () => {
    clients.delete(response)
  })
}

function broadcast(event: string, payload: unknown) {
  const message = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
  for (const client of clients) {
    client.write(message)
  }
}

async function readDevHtml(): Promise<string> {
  try {
    const html = await fs.readFile(outputFile, 'utf8')
    return injectDevClient(html)
  } catch (error) {
    if (state.error) {
      return injectDevClient(renderErrorPage(state.error))
    }

    throw error
  }
}

function injectDevClient(html: string): string {
  const injectedScript = `<script type="module">${createDevClientScript()}</script>`
  return html.includes('</body>')
    ? html.replace('</body>', `${injectedScript}</body>`)
    : `${html}\n${injectedScript}`
}

function createDevClientScript(): string {
  return String.raw`
const overlayId = 'lite-wiki-dev-error-overlay';
let knownVersion = 0;
let retryTimer = null;

connect();

function connect() {
  const source = new EventSource('/__lite-wiki/live');

  source.addEventListener('sync', (event) => {
    const payload = JSON.parse(event.data);
    knownVersion = payload.version ?? 0;
    if (payload.status === 'error' && payload.error) {
      renderError(payload.error);
      return;
    }

    clearError();
  });

  source.addEventListener('built', (event) => {
    const payload = JSON.parse(event.data);
    const nextVersion = payload.version ?? 0;
    if (nextVersion <= knownVersion) {
      return;
    }

    knownVersion = nextVersion;
    clearError();
    location.reload();
  });

  source.addEventListener('build-error', (event) => {
    const payload = JSON.parse(event.data);
    renderError(payload.message ?? 'Build failed.');
  });

  source.onerror = () => {
    renderError('开发服务器连接已断开，正在重连...');
    source.close();
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
    }
    retryTimer = setTimeout(connect, 1000);
  };
}

function renderError(message) {
  let overlay = document.getElementById(overlayId);
  if (!overlay) {
    overlay = document.createElement('pre');
    overlay.id = overlayId;
    overlay.style.position = 'fixed';
    overlay.style.inset = '0';
    overlay.style.margin = '0';
    overlay.style.padding = '20px';
    overlay.style.overflow = 'auto';
    overlay.style.whiteSpace = 'pre-wrap';
    overlay.style.background = 'rgba(17, 24, 39, 0.96)';
    overlay.style.color = '#f9fafb';
    overlay.style.font = '12px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace';
    overlay.style.zIndex = '2147483647';
    document.body.appendChild(overlay);
  }

  overlay.textContent = message;
}

function clearError() {
  document.getElementById(overlayId)?.remove();
}
`
}

function renderErrorPage(message: string): string {
  const escapedMessage = escapeHtml(message)
  return `<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>LiteWiki Dev Server</title>
</head>
<body>
  <pre style="white-space: pre-wrap; font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace;">${escapedMessage}</pre>
</body>
</html>
`
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function shouldIgnorePath(filePath: string): boolean {
  const relativePath = path.relative(rootDir, filePath)
  return relativePath.startsWith('dist/')
    || relativePath.startsWith('node_modules/')
    || relativePath.startsWith('.git/')
    || /(^|\/)\./.test(relativePath)
}

async function hasMeaningfulChange(filePath: string): Promise<boolean> {
  const nextToken = await readChangeToken(filePath)
  const previousToken = changeTokens.get(filePath)
  changeTokens.set(filePath, nextToken)
  return previousToken === undefined || previousToken !== nextToken
}

async function readChangeToken(filePath: string): Promise<string> {
  try {
    const stats = await fs.stat(filePath)
    return stats.isDirectory()
      ? `dir:${stats.mtimeMs}`
      : `file:${stats.size}:${stats.mtimeMs}`
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return 'missing'
    }

    throw error
  }
}

function readPort(portValue: string | undefined): number {
  if (!portValue) {
    return 4173
  }

  const parsedPort = Number.parseInt(portValue, 10)
  if (Number.isNaN(parsedPort) || parsedPort <= 0) {
    throw new Error(`无效端口: ${portValue}`)
  }

  return parsedPort
}

function registerShutdownHandlers() {
  const shutdown = () => {
    if (buildTimer) {
      clearTimeout(buildTimer)
      buildTimer = null
    }

    for (const watcher of watchers) {
      watcher.close()
    }

    for (const client of clients) {
      client.end()
    }

    server.close(() => {
      process.exit(0)
    })
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}
