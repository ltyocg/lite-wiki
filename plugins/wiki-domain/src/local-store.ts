import type { ApplicationResourceEntry } from '@lite-wiki/core'
import { assertDocumentId } from './document-model.ts'
import type {
  LiteWikiDocumentSeed,
  LiteWikiUserComponentSeed,
  LiteWikiUserStyleSeed,
  WorkspaceSeeds,
} from './types.ts'
import {
  createComponentPath,
  createDocumentSlug,
  createLocalStylePath,
  normalizeDocumentTitle,
  parseLocalComponentFilePath,
  parseLocalStyleFilePath,
} from './wiki-paths.ts'

const defaultSeedTimestamp = '2026-05-19T00:00:00.000Z'
const localDocsFilePath = 'lw://state/workspace/documents.json'
const localHomeResourcePrefix = 'lw://home/'
const workspaceFormat = 'lite-wiki'
const workspaceSchemaVersion = 2

type LocalDocumentRecord = {
  contentType?: unknown
  createdAt?: unknown
  id?: unknown
  parentId?: unknown
  source?: unknown
  system?: unknown
  title?: unknown
  updatedAt?: unknown
  slug?: unknown
}

export function readWorkspaceSeeds(files: readonly ApplicationResourceEntry[]): WorkspaceSeeds {
  const docsFile = files.find((file) => file.path === localDocsFilePath)
  if (!docsFile) {
    return {
      components: [],
      documents: [],
      styles: [],
    }
  }

  return {
    components: readComponentSeeds(files),
    documents: readDocumentSeeds(files),
    styles: readStyleSeeds(files),
  }
}

function readDocumentSeeds(files: readonly ApplicationResourceEntry[]): LiteWikiDocumentSeed[] {
  const docsFile = files.find((file) => file.path === localDocsFilePath)
  if (!docsFile) throw new Error(`未找到 ${localDocsFilePath}。`)

  const value = JSON.parse(docsFile.text) as { documents?: unknown; format?: unknown; schemaVersion?: unknown }
  if (value.format !== workspaceFormat || value.schemaVersion !== workspaceSchemaVersion) {
    throw new Error(`文档仓库必须使用 ${workspaceFormat} schema v${workspaceSchemaVersion}。`)
  }

  const records = Array.isArray(value.documents) ? value.documents : []
  return records.map((record, index) => normalizeDocumentSeed(record, index))
}

function readComponentSeeds(files: readonly ApplicationResourceEntry[]): LiteWikiUserComponentSeed[] {
  return files
    .filter((file) => file.path.startsWith(localHomeResourcePrefix) && /\.(jsx|tsx)$/i.test(file.path))
    .map((file) => normalizeComponentSeed(file))
    .filter((seed): seed is LiteWikiUserComponentSeed => seed !== null)
}

function readStyleSeeds(files: readonly ApplicationResourceEntry[]): LiteWikiUserStyleSeed[] {
  return files
    .filter((file) => file.path.startsWith(localHomeResourcePrefix) && file.type === 'text/css')
    .map((file) => normalizeStyleSeed(file))
    .filter((seed): seed is LiteWikiUserStyleSeed => seed !== null)
}

function normalizeDocumentSeed(record: unknown, index: number): LiteWikiDocumentSeed {
  if (!record || typeof record !== 'object') {
    throw new Error(`lw://state/workspace/documents.json 的 documents[${index}] 必须是对象。`)
  }

  const candidate = record as LocalDocumentRecord
  assertDocumentId(candidate.id, `documents[${index}]`)
  const slug = typeof candidate.slug === 'string' ? createDocumentSlug(candidate.slug) : null
  const title = typeof candidate.title === 'string' ? normalizeDocumentTitle(candidate.title) : null
  const source = typeof candidate.source === 'string' ? candidate.source : null
  if (!slug || !title || source === null) {
    throw new Error(`lw://state/workspace/documents.json 的 documents[${index}] 缺少 title、slug 或 source。`)
  }

  const parentId =
    candidate.parentId === null ? null : typeof candidate.parentId === 'string' ? candidate.parentId : undefined
  if (parentId !== null && parentId !== undefined) assertDocumentId(parentId, `documents[${index}].parentId`)
  if (parentId === undefined) {
    throw new Error(`lw://state/workspace/documents.json 的 documents[${index}] 缺少 parentId。`)
  }

  return {
    contentType:
      candidate.contentType === 'text/markdown' || candidate.contentType === 'text/mdx'
        ? candidate.contentType
        : undefined,
    createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : defaultSeedTimestamp,
    id: candidate.id,
    parentId,
    source,
    ...(candidate.system === true ? { system: true } : {}),
    title,
    updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : defaultSeedTimestamp,
    slug,
  }
}

function normalizeComponentSeed(file: ApplicationResourceEntry): LiteWikiUserComponentSeed | null {
  const componentReference = parseLocalComponentFilePath(file.path)
  if (!componentReference) return null

  const componentPath = createComponentPath(componentReference.relativePath)
  return {
    contentType: file.type === 'text/jsx' || file.type === 'text/tsx' ? file.type : undefined,
    createdAt: file.createdAt ?? defaultSeedTimestamp,
    parent: null,
    path: componentPath,
    previewSource: typeof file.attributes?.previewSource === 'string' ? file.attributes.previewSource : '',
    source: file.text,
    system: true,
    title:
      typeof file.attributes?.title === 'string' && file.attributes.title.trim() !== ''
        ? file.attributes.title
        : getComponentTitle(componentReference.relativePath),
    updatedAt: file.updatedAt ?? defaultSeedTimestamp,
  }
}

function getComponentTitle(relativePath: string): string {
  const fileName = relativePath.split('/').at(-1) ?? relativePath
  return fileName.replace(/\.(jsx|tsx)$/i, '')
}

function normalizeStyleSeed(file: ApplicationResourceEntry): LiteWikiUserStyleSeed | null {
  const styleReference = parseLocalStyleFilePath(file.path)
  if (!styleReference || file.type !== 'text/css') return null

  return {
    contentType: 'text/css',
    createdAt: file.createdAt ?? defaultSeedTimestamp,
    parent: null,
    path: createLocalStylePath(styleReference.relativePath),
    source: file.text,
    system: true,
    title: getStyleTitle(styleReference.relativePath),
    updatedAt: file.updatedAt ?? defaultSeedTimestamp,
  }
}

function getStyleTitle(relativePath: string): string {
  return relativePath.split('/').at(-1) ?? relativePath
}
