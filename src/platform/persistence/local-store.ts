import { assertDocumentId } from '../../plugins/wiki-domain/document-model.ts'
import type {
  LiteWikiDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
  WorkspaceSeeds,
} from '../../plugins/wiki-domain/types.ts'
import {
  createComponentPath,
  createDocumentSlug,
  createLocalComponentFilePath,
  createLocalStylePath,
  normalizeDocumentTitle,
  parseLocalComponentFilePath,
  parseLocalStyleFilePath,
} from '../../plugins/wiki-domain/wiki-paths.ts'

export const componentsStoreClassName = 'lite-wiki:components-store'
const defaultSeedTimestamp = '2026-05-19T00:00:00.000Z'
const localDocsFilePath = 'lw://system/workspace/documents.json'
const localComponentsPrefix = 'lw://component/'
const localStylesPrefix = 'lw://style/'
const writableVarPrefix = 'lw://variable/'
const workspaceFormat = 'lite-wiki'
const workspaceSchemaVersion = 2

export type ComponentStoreEntry = {
  createdAt?: string
  path: string
  previewSource?: string
  title?: string
  text: string
  type: string
  updatedAt?: string
}

type StoredVarFile = Pick<ComponentStoreEntry, 'path' | 'text' | 'type'>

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

export function readWorkspaceSeeds(): WorkspaceSeeds {
  const files = readComponentStoreEntries()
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

export function readComponentStoreEntries(): ComponentStoreEntry[] {
  const scriptElement = [...document.scripts].find(
    (element) => element.type === 'application/json' && element.classList.contains(componentsStoreClassName),
  )

  if (!scriptElement) {
    throw new Error('未找到 LiteWiki 组件仓库，无法读取本地内容种子。')
  }

  const parsedValue = JSON.parse(scriptElement.textContent ?? '[]') as unknown
  return Array.isArray(parsedValue) ? (parsedValue as ComponentStoreEntry[]) : []
}

export function replaceManagedComponentStoreEntries(
  entries: ComponentStoreEntry[],
  options: {
    documents: LiteWikiDocument[]
    userComponents: LiteWikiUserComponentEntity[]
    userStyles: LiteWikiUserStyleEntity[]
    varFiles: StoredVarFile[]
  },
): ComponentStoreEntry[] {
  return [
    ...entries.filter((entry) => !isManagedComponentStoreEntry(entry.path)),
    ...createManagedComponentStoreEntries(options),
  ].sort((left, right) => left.path.localeCompare(right.path))
}

export function serializeComponentStoreEntries(entries: ComponentStoreEntry[]): string {
  return JSON.stringify(entries).replace(/</g, '\\u003C')
}

function readDocumentSeeds(files: ComponentStoreEntry[]) {
  const docsFile = files.find((file) => file.path === localDocsFilePath)
  if (!docsFile) {
    throw new Error(`未找到 ${localDocsFilePath}。`)
  }

  const value = JSON.parse(docsFile.text) as { documents?: unknown; format?: unknown; schemaVersion?: unknown }
  if (value.format !== workspaceFormat || value.schemaVersion !== workspaceSchemaVersion) {
    throw new Error(`文档仓库必须使用 ${workspaceFormat} schema v${workspaceSchemaVersion}。`)
  }
  const records = Array.isArray(value.documents) ? value.documents : []

  return records.map((record, index) => normalizeDocumentSeed(record, index))
}

function readComponentSeeds(files: ComponentStoreEntry[]) {
  return files
    .filter((file) => file.path.startsWith(localComponentsPrefix))
    .map((file) => normalizeComponentSeed(file))
    .filter((seed): seed is NonNullable<typeof seed> => seed !== null)
}

function readStyleSeeds(files: ComponentStoreEntry[]) {
  return files
    .filter((file) => file.path.startsWith(localStylesPrefix))
    .map((file) => normalizeStyleSeed(file))
    .filter((seed): seed is NonNullable<typeof seed> => seed !== null)
}

function normalizeDocumentSeed(record: unknown, index: number) {
  if (!record || typeof record !== 'object') {
    throw new Error(`lw://system/workspace/documents.json 的 documents[${index}] 必须是对象。`)
  }

  const candidate = record as LocalDocumentRecord
  assertDocumentId(candidate.id, `documents[${index}]`)
  const slug = typeof candidate.slug === 'string' ? createDocumentSlug(candidate.slug) : null
  const title = typeof candidate.title === 'string' ? normalizeDocumentTitle(candidate.title) : null
  const source = typeof candidate.source === 'string' ? candidate.source : null

  if (!slug || !title || source === null) {
    throw new Error(`lw://system/workspace/documents.json 的 documents[${index}] 缺少 title、slug 或 source。`)
  }

  const parentId =
    candidate.parentId === null ? null : typeof candidate.parentId === 'string' ? candidate.parentId : undefined
  if (parentId !== null && parentId !== undefined) {
    assertDocumentId(parentId, `documents[${index}].parentId`)
  }
  if (parentId === undefined) {
    throw new Error(`lw://system/workspace/documents.json 的 documents[${index}] 缺少 parentId。`)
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

function normalizeComponentSeed(file: ComponentStoreEntry) {
  const componentReference = parseLocalComponentFilePath(file.path)
  if (!componentReference) {
    return null
  }

  const componentPath = createComponentPath(componentReference.relativePath)
  return {
    contentType: file.type === 'text/jsx' || file.type === 'text/tsx' ? file.type : undefined,
    createdAt: file.createdAt ?? defaultSeedTimestamp,
    parent: null,
    path: componentPath,
    previewSource: typeof file.previewSource === 'string' ? file.previewSource : '',
    source: file.text,
    system: true,
    title:
      typeof file.title === 'string' && file.title.trim() !== ''
        ? file.title
        : getComponentTitle(componentReference.relativePath),
    updatedAt: file.updatedAt ?? defaultSeedTimestamp,
  }
}

function getComponentTitle(relativePath: string): string {
  const fileName = relativePath.split('/').at(-1) ?? relativePath
  return fileName.replace(/\.(jsx|tsx)$/i, '')
}

function normalizeStyleSeed(file: ComponentStoreEntry) {
  const styleReference = parseLocalStyleFilePath(file.path)
  if (!styleReference || file.type !== 'text/css') {
    return null
  }

  return {
    contentType: 'text/css' as const,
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

function createManagedComponentStoreEntries(options: {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
  varFiles: StoredVarFile[]
}): ComponentStoreEntry[] {
  const documents = options.documents.map((document) => ({
    id: document.id,
    title: document.title,
    slug: document.slug,
    contentType: document.contentType,
    parentId: document.parentId,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
    ...(document.system ? { system: true } : {}),
    source: document.source,
  }))
  const docsUpdatedAt =
    [...documents.map((document) => document.updatedAt), defaultSeedTimestamp].sort((left, right) =>
      right.localeCompare(left),
    )[0] ?? defaultSeedTimestamp
  const docsCreatedAt =
    [...documents.map((document) => document.createdAt), defaultSeedTimestamp].sort((left, right) =>
      left.localeCompare(right),
    )[0] ?? defaultSeedTimestamp

  return [
    {
      createdAt: docsCreatedAt,
      path: localDocsFilePath,
      text: JSON.stringify({ format: workspaceFormat, schemaVersion: workspaceSchemaVersion, documents }, null, 2),
      type: 'application/json',
      updatedAt: docsUpdatedAt,
    },
    ...options.userComponents.map((component) => ({
      createdAt: component.createdAt,
      path: createLocalComponentFilePath(component.path),
      previewSource: component.previewSource.trim() !== '' ? component.previewSource : undefined,
      title: component.title,
      text: component.source,
      type: component.contentType,
      updatedAt: component.updatedAt,
    })),
    ...options.userStyles.map((style) => ({
      createdAt: style.createdAt,
      path: style.path,
      text: style.source,
      type: style.contentType,
      updatedAt: style.updatedAt,
    })),
    ...options.varFiles.map((file) => ({
      path: file.path,
      text: file.text,
      type: file.type,
    })),
  ]
}

function isManagedComponentStoreEntry(path: string): boolean {
  return (
    path === localDocsFilePath ||
    parseLocalComponentFilePath(path) !== null ||
    parseLocalStyleFilePath(path) !== null ||
    path.startsWith(writableVarPrefix)
  )
}
