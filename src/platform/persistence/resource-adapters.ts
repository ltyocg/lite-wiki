import {parseResourceUri} from '../../kernel/resources/resource-address.ts'
import type {LiteWikiDocument, LiteWikiUserComponentEntity, LiteWikiUserStyleEntity} from '../../plugins/wiki-domain/types.ts'
import {createTextResourceRecord, type ResourceRecord, type ResourceSnapshot} from '../resources/resource-store.ts'
import {componentsStoreClassName, type ComponentStoreEntry, readComponentStoreEntries, replaceManagedComponentStoreEntries, serializeComponentStoreEntries} from './local-store.ts'

export type OpfsDraftAdapterOptions = {
  directoryName?: string
  fileName?: string
}

export type DraftPersistenceAdapter = {
  clear(): Promise<void>
  load(): Promise<ResourceSnapshot | null>
  save(snapshot: ResourceSnapshot): Promise<void>
}

export type HtmlManifestExportOptions = {
  documents: LiteWikiDocument[]
  title: string
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
  varFiles: ComponentStoreEntry[]
}

export class HtmlManifestAdapter {
  load(): ResourceSnapshot {
    return {
      entries: readComponentStoreEntries().map(toResourceRecord),
      revision: 0,
    }
  }

  createManagedEntries(options: HtmlManifestExportOptions): ComponentStoreEntry[] {
    return replaceManagedComponentStoreEntries(readComponentStoreEntries(), {
      documents: options.documents,
      userComponents: options.userComponents,
      userStyles: options.userStyles,
      varFiles: options.varFiles,
    })
  }

  createHtmlDocument(entries: ComponentStoreEntry[], title: string): string {
    const nextDocumentElement = document.documentElement.cloneNode(true) as HTMLHtmlElement
    pruneRuntimeNodes(nextDocumentElement)

    const titleElement = nextDocumentElement.querySelector('head > title')
    if (titleElement) titleElement.textContent = title

    const componentStoreScript = nextDocumentElement.querySelector(
      createScriptSelector(componentsStoreClassName, 'application/json'),
    )
    if (!(componentStoreScript instanceof HTMLScriptElement)) {
      throw new Error('未找到 LiteWiki 组件仓库脚本，无法导出当前页面。')
    }
    componentStoreScript.textContent = serializeComponentStoreEntries(entries)
    return `<!DOCTYPE html>\n${nextDocumentElement.outerHTML}`
  }
}

export class OpfsDraftAdapter implements DraftPersistenceAdapter {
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

export function createDraftPersistenceAdapter(): DraftPersistenceAdapter {
  return new OpfsDraftAdapter()
}

function toResourceRecord(entry: ComponentStoreEntry): ResourceRecord {
  const address = parseResourceUri(entry.path)
  if (!address) throw new Error(`HTML manifest 中包含非法资源地址：${entry.path}`)
  return createTextResourceRecord(address, entry.text, entry.type, {
    attributes: {
      ...(entry.title ? { title: entry.title } : {}),
      ...(entry.previewSource ? { previewSource: entry.previewSource } : {}),
    },
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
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

function pruneRuntimeNodes(documentElement: HTMLHtmlElement) {
  const titleElement = documentElement.querySelector('head > title')
  if (titleElement) {
    let nextSibling = titleElement.nextSibling
    while (nextSibling) {
      const nodeToRemove = nextSibling
      nextSibling = nextSibling.nextSibling
      nodeToRemove.parentNode?.removeChild(nodeToRemove)
    }
  }

  const bootstrapScriptElement = documentElement.querySelector(createScriptSelector('lite-wiki:bootstrap', 'module'))
  if (!(bootstrapScriptElement instanceof HTMLScriptElement)) return

  let nextSibling = bootstrapScriptElement.nextSibling
  while (nextSibling) {
    const nodeToRemove = nextSibling
    nextSibling = nextSibling.nextSibling
    nodeToRemove.parentNode?.removeChild(nodeToRemove)
  }
}

function createScriptSelector(className: string, type: string): string {
  return `script.${CSS.escape(className)}[type="${type}"]`
}

function isNotFoundError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotFoundError'
}
