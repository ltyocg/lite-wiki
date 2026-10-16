import type { ApplicationResourceEntry } from '../../kernel/application-types.ts'
import type { ResourceSnapshotPersistence, ResourceStore } from '../../kernel/index.ts'
import { applicationStateStoreName } from '../../kernel/index.ts'
import { parseResourceUri } from '../../kernel/resources/resource-address.ts'
import { findHtmlStoreScript, pruneHtmlRuntimeNodes } from '../html.ts'
import { type ResourceRecord, type ResourceSnapshot } from '../resources/resource-store.ts'
import { serializeApplicationState } from './local-store.ts'

export type OpfsDraftAdapterOptions = {
  directoryName?: string
  fileName?: string
}

export class HtmlApplicationStatePersistence {
  private scheduled = false
  private started = false
  private controller = new AbortController()
  private readonly resourceStore: ResourceStore

  constructor(resourceStore: ResourceStore) {
    this.resourceStore = resourceStore
  }

  start(): void {
    if (this.started) return
    if (this.controller.signal.aborted) this.controller = new AbortController()
    this.started = true
    const schedule = () => this.schedule()
    this.resourceStore.subscribe({ host: 'home' }, schedule, { signal: this.controller.signal })
    this.resourceStore.subscribe({ host: 'state' }, schedule, { signal: this.controller.signal })
    this.sync()

    window.addEventListener('pagehide', () => this.flush(), { signal: this.controller.signal })
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden') this.flush()
      },
      { signal: this.controller.signal },
    )
  }

  stop(): void {
    this.controller.abort()
    this.started = false
  }

  flush(): void {
    this.scheduled = false
    this.sync()
  }

  createHtmlDocument(title: string): string {
    this.flush()
    const nextDocumentElement = document.documentElement.cloneNode(true) as HTMLHtmlElement
    pruneHtmlRuntimeNodes(nextDocumentElement)

    const titleElement = nextDocumentElement.querySelector('head > title')
    if (titleElement) titleElement.textContent = title

    const applicationStateScript = findHtmlStoreScript(nextDocumentElement, applicationStateStoreName)
    if (!applicationStateScript) {
      throw new Error('未找到 LiteWiki 应用状态脚本，无法导出当前页面。')
    }
    return `<!DOCTYPE html>\n${nextDocumentElement.outerHTML}`
  }

  private schedule(): void {
    if (this.scheduled) return
    this.scheduled = true
    queueMicrotask(() => {
      if (!this.scheduled) return
      this.flush()
    })
  }

  private sync(): void {
    const applicationStateScript = findHtmlStoreScript(document, applicationStateStoreName)
    if (!applicationStateScript) {
      throw new Error('未找到 LiteWiki 应用状态脚本，无法同步当前页面。')
    }
    applicationStateScript.textContent = serializeApplicationState(readPersistentTextEntries(this.resourceStore))
  }
}

export class OpfsDraftAdapter implements ResourceSnapshotPersistence {
  private readonly directoryName: string
  private readonly fileName: string

  constructor(options: OpfsDraftAdapterOptions = {}) {
    this.directoryName = options.directoryName ?? 'lite-wiki'
    this.fileName = options.fileName ?? 'active-workspace.json'
  }

  async clear(): Promise<void> {
    const root = await this.getRoot()
    const directory = await root.getDirectoryHandle(this.directoryName).catch(() => null)
    if (!directory) return
    await directory.removeEntry(this.fileName).catch((error: unknown) => {
      if (!isNotFoundError(error)) throw error
    })
  }

  async load(): Promise<ResourceSnapshot | null> {
    const root = await this.getRoot()
    const directory = await root.getDirectoryHandle(this.directoryName).catch(() => null)
    if (!directory) return null

    const fileHandle = await directory.getFileHandle(this.fileName).catch(() => null)
    if (!fileHandle) return null
    const text = await (await fileHandle.getFile()).text()
    try {
      return parseResourceSnapshot(JSON.parse(text) as unknown)
    } catch {
      return null
    }
  }

  async save(snapshot: ResourceSnapshot): Promise<void> {
    const root = await this.getRoot()
    const directory = await root.getDirectoryHandle(this.directoryName, { create: true })
    const fileHandle = await directory.getFileHandle(this.fileName, { create: true })
    const writable = await fileHandle.createWritable()
    await writable.write(serializeResourceSnapshot(snapshot))
    await writable.close()
  }

  private async getRoot(): Promise<FileSystemDirectoryHandle> {
    const storage = typeof navigator === 'undefined' ? null : navigator.storage
    const getDirectory = (
      storage as (StorageManager & { getDirectory?: () => Promise<FileSystemDirectoryHandle> }) | null
    )?.getDirectory
    if (!getDirectory) throw new Error('当前运行环境不支持 Origin Private File System。')
    return getDirectory.call(storage)
  }
}

export function createSnapshotPersistenceAdapter(): ResourceSnapshotPersistence {
  return new OpfsDraftAdapter()
}

function readPersistentTextEntries(resourceStore: ResourceStore): ApplicationResourceEntry[] {
  return [...resourceStore.list({ host: 'home' }), ...resourceStore.list({ host: 'state' })].flatMap((metadata) => {
    const content = resourceStore.read(metadata.address)
    if (!content) return []
    if (content.kind !== 'text') {
      throw new Error(`持久化资源必须是文本：${metadata.address.canonicalUri}`)
    }
    return [
      {
        attributes: metadata.attributes,
        createdAt: metadata.createdAt,
        path: metadata.address.canonicalUri,
        text: content.text,
        type: content.mimeType,
        updatedAt: metadata.updatedAt,
      },
    ]
  })
}

function parseResourceSnapshot(value: unknown): ResourceSnapshot | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as { entries?: unknown; revision?: unknown }
  if (!Array.isArray(candidate.entries) || typeof candidate.revision !== 'number') return null

  const entries: ResourceRecord[] = []
  for (const entry of candidate.entries) {
    if (!entry || typeof entry !== 'object') return null
    const candidateEntry = entry as {
      address?: unknown
      attributes?: unknown
      content?: unknown
      createdAt?: unknown
      updatedAt?: unknown
    }
    const serializedAddress = candidateEntry.address
    const addressValue =
      typeof serializedAddress === 'string'
        ? serializedAddress
        : serializedAddress && typeof serializedAddress === 'object'
          ? (serializedAddress as { canonicalUri?: unknown }).canonicalUri
          : null
    const address = typeof addressValue === 'string' ? parseResourceUri(addressValue) : null
    const content = parseSerializedContent(candidateEntry.content)
    if (!address || !content) return null
    entries.push({
      address,
      attributes: isRecord(candidateEntry.attributes) ? candidateEntry.attributes : undefined,
      content,
      createdAt: typeof candidateEntry.createdAt === 'string' ? candidateEntry.createdAt : undefined,
      updatedAt: typeof candidateEntry.updatedAt === 'string' ? candidateEntry.updatedAt : undefined,
    })
  }

  return { entries, revision: candidate.revision }
}

function parseSerializedContent(value: unknown): ResourceRecord['content'] | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as { kind?: unknown; mimeType?: unknown; text?: unknown; bytes?: unknown }
  if (typeof candidate.mimeType !== 'string') return null
  if (candidate.kind === 'text' && typeof candidate.text === 'string') {
    return { kind: 'text', mimeType: candidate.mimeType, text: candidate.text }
  }
  if (
    candidate.kind === 'binary' &&
    Array.isArray(candidate.bytes) &&
    candidate.bytes.every((byte) => Number.isInteger(byte))
  ) {
    return { kind: 'binary', mimeType: candidate.mimeType, bytes: Uint8Array.from(candidate.bytes) }
  }
  return null
}

function serializeResourceSnapshot(snapshot: ResourceSnapshot): string {
  return JSON.stringify({
    entries: snapshot.entries.map((entry) => ({
      address: typeof entry.address === 'string' ? entry.address : entry.address.canonicalUri,
      attributes: entry.attributes,
      content:
        entry.content.kind === 'text'
          ? entry.content
          : { kind: 'binary', mimeType: entry.content.mimeType, bytes: [...entry.content.bytes] },
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    })),
    revision: snapshot.revision,
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function isNotFoundError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotFoundError'
}
