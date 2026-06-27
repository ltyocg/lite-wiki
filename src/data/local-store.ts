import {createComponentPath, createDocumentPath, parseLocalComponentFilePath} from '../features/wiki/lib/wiki-paths.ts'
import type {WorkspaceSeeds} from '../features/wiki/types.ts'

const localStoreClassName = 'lite-wiki:local-store'
const defaultSeedTimestamp = '2026-05-19T00:00:00.000Z'

type LocalStoreFile = {
  createdAt?: string
  path: string
  text: string
  type: string
  updatedAt?: string
}

type LocalStoreData = {
  files?: LocalStoreFile[]
}

type LocalDocumentRecord = {
  contentType?: unknown
  createdAt?: unknown
  parent?: unknown
  source?: unknown
  system?: unknown
  title?: unknown
  updatedAt?: unknown
}

export function readWorkspaceSeeds(): WorkspaceSeeds {
  const scriptElement = [...document.scripts].find(
    (element) =>
      element.type === 'application/json' && element.classList.contains(localStoreClassName),
  )

  if (!scriptElement) {
    throw new Error('未找到 LiteWiki 本地内容仓库。')
  }

  const parsedValue = JSON.parse(scriptElement.textContent ?? '{}') as LocalStoreData
  const files = Array.isArray(parsedValue.files) ? parsedValue.files : []

  return {
    components: readComponentSeeds(files),
    documents: readDocumentSeeds(files),
  }
}

function readDocumentSeeds(files: LocalStoreFile[]) {
  const docsFile = files.find((file) => file.path === '$:/local/docs.json')
  if (!docsFile) {
    throw new Error('未找到 $:/local/docs.json。')
  }

  const value = JSON.parse(docsFile.text) as { documents?: unknown }
  const records = Array.isArray(value.documents) ? value.documents : []

  return records.map((record, index) => normalizeDocumentSeed(record, index))
}

function readComponentSeeds(files: LocalStoreFile[]) {
  return files
    .filter((file) => file.path.startsWith('$:/local/components/'))
    .map((file) => normalizeComponentSeed(file))
    .filter((seed): seed is NonNullable<typeof seed> => seed !== null)
}

function normalizeDocumentSeed(record: unknown, index: number) {
  if (!record || typeof record !== 'object') {
    throw new Error(`$:/local/docs.json 的 documents[${index}] 必须是对象。`)
  }

  const candidate = record as LocalDocumentRecord
  const title = typeof candidate.title === 'string' ? createDocumentPath(candidate.title) : null
  const source = typeof candidate.source === 'string' ? candidate.source : null

  if (!title || source === null) {
    throw new Error(`$:/local/docs.json 的 documents[${index}] 缺少 title 或 source。`)
  }

  const parent = typeof candidate.parent === 'string' ? createDocumentPath(candidate.parent) : null

  return {
    contentType:
      candidate.contentType === 'text/markdown' || candidate.contentType === 'text/mdx'
        ? candidate.contentType
        : undefined,
    createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : defaultSeedTimestamp,
    parent,
    source,
    ...(candidate.system === true ? { system: true } : {}),
    title,
    updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : defaultSeedTimestamp,
  }
}

function normalizeComponentSeed(file: LocalStoreFile) {
  const componentReference = parseLocalComponentFilePath(file.path)
  if (!componentReference) {
    return null
  }

  return {
    contentType: file.type === 'text/jsx' || file.type === 'text/tsx' ? file.type : undefined,
    createdAt: file.createdAt ?? defaultSeedTimestamp,
    parent: null,
    path: createComponentPath(componentReference.relativePath),
    source: file.text,
    system: true,
    title: getComponentTitle(componentReference.relativePath),
    updatedAt: file.updatedAt ?? defaultSeedTimestamp,
  }
}

function getComponentTitle(relativePath: string): string {
  const fileName = relativePath.split('/').at(-1) ?? relativePath
  return fileName.replace(/\.(jsx|tsx)$/i, '')
}
