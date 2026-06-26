import fs from 'node:fs/promises'
import path from 'node:path'

type LiteWikiEntryMeta = {
  contentType: string
  createdAt: string
  id: string
  parent: string | null
  system?: boolean
  title: string
  updatedAt: string
}

type LiteWikiEntriesMeta = {
  components?: LiteWikiEntryMeta[]
  documents: LiteWikiEntryMeta[]
}

export type WorkspaceSeedEntry = LiteWikiEntryMeta & {
  source: string
}

export type WorkspaceSeedStore = {
  components?: WorkspaceSeedEntry[]
  documents: WorkspaceSeedEntry[]
}

const fileExtensionByContentType = new Map<string, string>([
  ['text/jsx', '.jsx'],
  ['text/markdown', '.md'],
  ['text/mdx', '.mdx'],
  ['text/tsx', '.tsx'],
])

export async function loadWorkspaceSeedStore(rootDir: string): Promise<WorkspaceSeedStore> {
  const entriesDir = path.join(rootDir, 'entries')
  const metaFile = path.join(entriesDir, '.meta.json')
  const metadata = parseEntriesMeta(JSON.parse(await fs.readFile(metaFile, 'utf8')))
  assertNoDuplicateEntryFiles(metadata)
  const documents = await Promise.all(
    metadata.documents.map((entry) => loadEntrySource(entriesDir, entry)),
  )
  const components = metadata.components
    ? await Promise.all(metadata.components.map((entry) => loadEntrySource(entriesDir, entry)))
    : undefined

  return {
    documents,
    ...(components ? { components } : {}),
  }
}

function parseEntriesMeta(value: unknown): LiteWikiEntriesMeta {
  if (!value || typeof value !== 'object') {
    throw new Error('entries/.meta.json 必须是对象。')
  }

  const candidate = value as Record<string, unknown>
  const documents = parseEntryMetaList(candidate.documents, 'documents')
  const components =
    candidate.components === undefined
      ? undefined
      : parseEntryMetaList(candidate.components, 'components')

  return {
    documents,
    ...(components ? { components } : {}),
  }
}

function parseEntryMetaList(value: unknown, key: 'documents' | 'components'): LiteWikiEntryMeta[] {
  if (!Array.isArray(value)) {
    throw new Error(`entries/.meta.json 的 ${key} 必须是数组。`)
  }

  return value.map((entry, index) => parseEntryMeta(entry, `${key}[${index}]`))
}

function parseEntryMeta(value: unknown, label: string): LiteWikiEntryMeta {
  if (!value || typeof value !== 'object') {
    throw new Error(`entries/.meta.json 的 ${label} 必须是对象。`)
  }

  const candidate = value as Record<string, unknown>
  const { contentType, createdAt, id, parent, title, updatedAt } = candidate

  if (
    typeof contentType !== 'string' ||
    typeof createdAt !== 'string' ||
    typeof id !== 'string' ||
    (parent !== null && typeof parent !== 'string') ||
    typeof title !== 'string' ||
    typeof updatedAt !== 'string'
  ) {
    throw new Error(`entries/.meta.json 的 ${label} 字段不完整。`)
  }

  return {
    contentType,
    createdAt,
    id,
    parent,
    ...(candidate.system === true ? { system: true } : {}),
    title,
    updatedAt,
  }
}

async function loadEntrySource(
  entriesDir: string,
  entry: LiteWikiEntryMeta,
): Promise<WorkspaceSeedEntry> {
  const extension = fileExtensionByContentType.get(entry.contentType)
  if (!extension) {
    throw new Error(`不支持的 entries contentType: ${entry.contentType}`)
  }

  const sourceFile = path.join(entriesDir, `${getEntryFileStem(entry)}${extension}`)
  const source = await fs.readFile(sourceFile, 'utf8')

  return {
    ...entry,
    source,
  }
}

function assertNoDuplicateEntryFiles(metadata: LiteWikiEntriesMeta) {
  const seenFiles = new Set<string>()

  for (const entry of [...metadata.documents, ...(metadata.components ?? [])]) {
    const fileName = getEntryFileName(entry)
    if (seenFiles.has(fileName)) {
      throw new Error(`entries 中存在重复文件名：${fileName}`)
    }

    seenFiles.add(fileName)
  }
}

function getEntryFileName(entry: LiteWikiEntryMeta): string {
  const extension = fileExtensionByContentType.get(entry.contentType)
  if (!extension) {
    throw new Error(`不支持的 entries contentType: ${entry.contentType}`)
  }

  return `${getEntryFileStem(entry)}${extension}`
}

function getEntryFileStem(entry: LiteWikiEntryMeta): string {
  const fileStem = entry.title.trim()
  if (fileStem === '') {
    throw new Error(`entries/.meta.json 中 ${entry.id} 的 title 不能为空。`)
  }

  if (/[\\/]/.test(fileStem)) {
    throw new Error(`entries/.meta.json 中 ${entry.id} 的 title 不能包含路径分隔符。`)
  }

  return fileStem
}
