import { validateEditableWikiItems } from '@lite-wiki/wiki-domain/helpers'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { maxEditableBytes, type WikiDatabase } from './database.ts'

const wikiPath = '/api/v1/wiki'
const singleStrongEtag = /^"[\x21\x23-\x7e]+"$/
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

export function createWikiServer(options: {
  origin: URL
  page: string
  database: Pick<WikiDatabase, 'read' | 'write'>
}) {
  const { origin, page, database } = options
  return createServer({ headersTimeout: 10_000, requestTimeout: 30_000 }, (request, response) => {
    response.setHeader('Cache-Control', 'no-store, no-transform')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Content-Security-Policy', "frame-ancestors 'none'")
    void handleRequest(request, response).catch((error: unknown) => {
      if (request.aborted || response.destroyed) return
      console.error('LiteWiki request failed:', error instanceof Error ? error.message : String(error))
      send(response, 500, 'Wiki storage is unavailable.')
    })
  })

  async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.headers.host?.toLowerCase() !== origin.host) return send(response, 403, 'Host not allowed.')

    const path = request.url?.split('?', 1)[0]
    if (path === '/') {
      if (request.method !== 'GET') return methodNotAllowed(response, 'GET')
      return send(response, 200, page, 'text/html; charset=utf-8')
    }
    if (path !== wikiPath) return send(response, 404, 'Not found.')
    if (request.method === 'GET') {
      const { etag, json } = database.read()
      response.setHeader('ETag', etag)
      return send(response, 200, json, 'application/json; charset=utf-8')
    }
    if (request.method !== 'PUT') return methodNotAllowed(response, 'GET, PUT')
    if (request.headers.origin !== origin.origin) return send(response, 403, 'Origin not allowed.')

    const etag = request.headers['if-match']
    if (etag === undefined) return send(response, 428, 'If-Match is required.')
    if (typeof etag !== 'string' || !singleStrongEtag.test(etag))
      return send(response, 400, 'If-Match must be one strong ETag.')
    if (
      request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json' ||
      (request.headers['content-encoding'] && request.headers['content-encoding'] !== 'identity')
    )
      return send(response, 415, 'Expected uncompressed application/json.')

    const bytes = await readBody(request)
    if (bytes === null) {
      response.setHeader('Connection', 'close')
      return send(response, 413, 'The editable Wiki snapshot exceeds 16 MiB.')
    }
    let json: string
    try {
      json = utf8.decode(bytes)
      validateEditableWikiItems(JSON.parse(json))
    } catch {
      return send(response, 400, 'Invalid editable Wiki snapshot.')
    }
    const saved = database.write(etag, json)
    if (saved === null) return send(response, 412, 'The Wiki has changed.')
    response.setHeader('ETag', saved)
    response.writeHead(204).end()
  }
}

async function readBody(request: IncomingMessage): Promise<Buffer | null> {
  if (Number(request.headers['content-length']) > maxEditableBytes) return null
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > maxEditableBytes) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

function send(response: ServerResponse, status: number, body: string, contentType = 'text/plain; charset=utf-8'): void {
  response.writeHead(status, { 'Content-Type': contentType }).end(body)
}

function methodNotAllowed(response: ServerResponse, methods: string): void {
  response.setHeader('Allow', methods)
  send(response, 405, 'Method not allowed.')
}
