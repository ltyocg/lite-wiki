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
  const pageBuffer = Buffer.from(page, 'utf8')
  return createServer({ headersTimeout: 10_000, requestTimeout: 30_000 }, (request, response) => {
    response.setHeader('Cache-Control', 'no-store, no-transform')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Content-Security-Policy', "frame-ancestors 'none'")
    void handleRequest(request, response).catch((error: unknown) => {
      if (request.destroyed || response.destroyed || response.writableEnded) return
      if (response.headersSent) {
        response.destroy()
        return
      }
      console.error('LiteWiki request failed:', error instanceof Error ? error.message : String(error))
      send(response, 500, 'Wiki storage is unavailable.')
    })
  })

  async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (normalizeHost(request.headers.host, origin.protocol) !== origin.host) {
      return send(response, 403, 'Host not allowed.')
    }

    const path = request.url?.split('?', 1)[0]
    if (path === '/') {
      if (request.method !== 'GET') return methodNotAllowed(response, 'GET')
      return sendBuffer(response, 200, pageBuffer, 'text/html; charset=utf-8')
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
    const contentEncoding = request.headers['content-encoding']
    if (
      request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json' ||
      (contentEncoding && contentEncoding.trim().toLowerCase() !== 'identity')
    )
      return send(response, 415, 'Expected uncompressed application/json.')

    const contentLengthHeader = request.headers['content-length']
    if (contentLengthHeader !== undefined && !/^\d+$/.test(contentLengthHeader.trim())) {
      return send(response, 400, 'Invalid Content-Length.')
    }
    const bytes = await readBody(request, contentLengthHeader)
    if (bytes === null) {
      response.setHeader('Connection', 'close')
      response.once('finish', () => {
        if (!request.destroyed) request.destroy()
      })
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

async function readBody(request: IncomingMessage, contentLengthHeader?: string): Promise<Buffer | null> {
  if (contentLengthHeader !== undefined && Number(contentLengthHeader) > maxEditableBytes) return null
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > maxEditableBytes) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

function normalizeHost(value: string | undefined, protocol: string): string | undefined {
  if (!value) return undefined
  const lower = value.toLowerCase()
  const defaultPort = protocol === 'https:' ? ':443' : protocol === 'http:' ? ':80' : ''
  return defaultPort && lower.endsWith(defaultPort) ? lower.slice(0, -defaultPort.length) : lower
}

function sendBuffer(response: ServerResponse, status: number, body: Buffer, contentType: string): void {
  response.writeHead(status, { 'Content-Type': contentType, 'Content-Length': body.byteLength }).end(body)
}

function send(response: ServerResponse, status: number, body: string, contentType = 'text/plain; charset=utf-8'): void {
  sendBuffer(response, status, Buffer.from(body, 'utf8'), contentType)
}

function methodNotAllowed(response: ServerResponse, methods: string): void {
  response.setHeader('Allow', methods)
  send(response, 405, 'Method not allowed.')
}
