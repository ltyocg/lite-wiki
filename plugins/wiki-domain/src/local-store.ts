import { isTextMimeType, type Resource, type StoreChange, type StoreReader, type StoreWriter } from '@lite-wiki/core'
import { documentsBundle } from './content-bundles.ts'
import { createDocumentSlug, normalizeDocumentTitle } from './document-paths.ts'
import { createWikiDomainError } from './domain-errors.ts'
import {
  isDocumentContentType,
  type LiteWikiDocumentContentType,
  type LiteWikiUserComponentContentType,
  type LiteWikiUserStyleContentType
} from './wiki-content.ts'
import {
  assertUniqueContentPaths,
  componentResourcePrefix,
  createComponentPath,
  createComponentResourceId,
  createDirectoryPath,
  createLocalStylePath
} from './wiki-paths.ts'
import type { WikiContent } from './wiki-storage.ts'

/** Store 记录缺省时间戳的统一兜底值。 */
const fallbackTimestamp = '2026-05-19T00:00:00.000Z'

/** 工作区实体模型；由下方 Resource 记录读写函数产出和回收。 */
type LiteWikiBaseEntity = {
  createdAt: string
  /**
   * Store 中的 ResourceId：文档是 22 位 base62 随机串（位于 documents Bundle），
   * 组件/样式由内容路径派生（`$:/components/<路径>`，顶层松散资源）。
   */
  id: string
  source: string
  title: string
  updatedAt: string
}

export type LiteWikiDocument = LiteWikiBaseEntity & {
  canonicalPath: string
  contentType: LiteWikiDocumentContentType
  kind: 'document'
  parentId: string | null
  slug: string
}

type LiteWikiFileEntity = LiteWikiBaseEntity & { order?: number }

export type LiteWikiUserComponentEntity = LiteWikiFileEntity & {
  contentType: LiteWikiUserComponentContentType
  kind: 'component'
  /** 组件路径；与 title 一致，层级由路径段派生。 */
  path: string
  previewSource: string
}

export type LiteWikiUserStyleEntity = LiteWikiFileEntity & {
  contentType: LiteWikiUserStyleContentType
  kind: 'style'
  /** 样式路径；与 title 一致，层级由路径段派生。 */
  path: string
}

export type LiteWikiFile = LiteWikiUserComponentEntity | LiteWikiUserStyleEntity
export type LiteWikiEntity = LiteWikiDocument | LiteWikiFile
export type LiteWikiDirectory = Pick<LiteWikiFileEntity, 'id' | 'order' | 'createdAt' | 'updatedAt'> & {
  kind: 'directory'
  path: string
}

const managedFileResourceTypes = new Set(['component', 'style', 'directory'])

export function readWorkspaceResourceGroups(resourceStore: StoreReader): {
  documentResources: Resource[]
  fileResources: Resource[]
} {
  const documentResources =
    resourceStore
      .getBundle(documentsBundle.id)
      ?.entries.filter(
        (record) => record.fields.resourceType === 'document' && isTextMimeType(record.content.mimeType)
      ) ?? []
  const fileResources = resourceStore
    .listResources({ prefix: componentResourcePrefix })
    .filter(
      (record) =>
        isTextMimeType(record.content.mimeType) &&
        typeof record.fields.resourceType === 'string' &&
        managedFileResourceTypes.has(record.fields.resourceType)
    )
  return { documentResources, fileResources }
}

export function readWorkspaceResources(resourceStore: StoreReader): Resource[] {
  const { documentResources, fileResources } = readWorkspaceResourceGroups(resourceStore)
  return [...documentResources, ...fileResources]
}

export function syncWorkspaceResources(
  resourceStore: StoreReader & StoreWriter,
  previous: WikiContent,
  next: WikiContent
): void {
  const files = [...next.userComponents, ...next.userStyles, ...next.userDirectories]
  assertUniqueContentPaths(files.map(({ path }) => path))

  const changes: StoreChange[] = []
  const before = previous.documents
  const after = next.documents
  if (before !== after) {
    if (before.length === after.length && after.every(({ id }, index) => id === before[index].id)) {
      for (const [index, document] of after.entries()) {
        if (before[index] !== document) changes.push(writeChange(createDocumentResourceRecord(document)))
      }
    } else {
      // 只有顺序或成员变更才替换 Bundle，保留未编辑条目的记录。
      const bundle = resourceStore.getBundle(documentsBundle.id)
      const entries = new Map(bundle?.entries.map((entry) => [entry.id, entry]))
      const documents = new Map(before.map((document) => [document.id, document]))
      changes.push({
        type: 'write-bundle',
        id: documentsBundle.id,
        write: {
          ...bundle,
          bundleType: documentsBundle.bundleType,
          entries: after.map(
            (document) =>
              (documents.get(document.id) === document && entries.get(document.id)) ||
              createDocumentResourceRecord(document)
          )
        }
      })
    }
  }

  const previousFiles = [...previous.userComponents, ...previous.userStyles, ...previous.userDirectories]
  const previousById = new Map(previousFiles.map((file) => [file.id, file]))
  const nextIds = new Set(files.map(({ id }) => id))
  for (const { id, path } of previousFiles) {
    if (nextIds.has(id)) continue
    if (resourceStore.getResourceVersions(id).some(({ readonly }) => readonly)) {
      throw createWikiDomainError(`Cannot remove read-only file: ${path}`, 'fileMoveReadonly', { path })
    }
    changes.push({ type: 'delete-resource', id })
  }
  for (const file of files) {
    const original = previousById.get(file.id)
    if (file === original) continue
    if (!original && resourceStore.get(file.id)) {
      throw createWikiDomainError('The destination already contains an entry with this name.', 'fileMoveConflict', {
        title: file.path
      })
    }
    const record =
      file.kind === 'component'
        ? createComponentResourceRecord(file)
        : file.kind === 'style'
          ? createStyleResourceRecord(file)
          : createDirectoryResourceRecord(file)
    changes.push(writeChange(record))
  }
  resourceStore.applyChanges(changes)
}

function writeChange({ id, ...write }: Resource): StoreChange {
  return { type: 'write-resource', id, write }
}

function createDirectoryResourceRecord(directory: LiteWikiDirectory): Resource {
  return {
    id: createComponentResourceId(directory.path),
    content: { mimeType: 'text/plain', data: '' },
    fields: {
      resourceType: 'directory',
      title: directory.path,
      ...(directory.order === undefined ? {} : { order: directory.order })
    },
    createdAt: directory.createdAt,
    updatedAt: directory.updatedAt
  }
}

export function writeComponentDirectory(store: StoreWriter, directory: LiteWikiDirectory): void {
  const { id, ...record } = createDirectoryResourceRecord(directory)
  store.writeResource(id, record)
}

function normalizeOrder(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

export function readDirectoryResourceRecord(record: Resource): LiteWikiDirectory | null {
  if (record.fields.resourceType !== 'directory' || typeof record.fields.title !== 'string') return null
  const path = parseValidPath(record.fields.title, createDirectoryPath)
  if (!path || record.id !== createComponentResourceId(path)) return null
  const order = normalizeOrder(record.fields.order)
  return {
    id: record.id,
    kind: 'directory',
    path,
    ...(order !== undefined ? { order } : {}),
    createdAt: record.createdAt ?? fallbackTimestamp,
    updatedAt: record.updatedAt ?? fallbackTimestamp
  }
}

function createDocumentResourceRecord(document: LiteWikiDocument): Resource {
  return {
    id: document.id,
    content: { mimeType: document.contentType, data: document.source },
    fields: {
      contentType: document.contentType,
      parentId: document.parentId,
      resourceType: 'document',
      slug: document.slug,
      title: document.title
    },
    createdAt: document.createdAt,
    updatedAt: document.updatedAt
  }
}

function createComponentResourceRecord(component: LiteWikiUserComponentEntity): Resource {
  return {
    id: createComponentResourceId(component.path),
    content: { mimeType: component.contentType, data: component.source },
    fields: {
      resourceType: 'component',
      ...(component.order !== undefined ? { order: component.order } : {}),
      ...(component.previewSource.trim() !== '' ? { previewSource: component.previewSource } : {}),
      title: component.path
    },
    createdAt: component.createdAt,
    updatedAt: component.updatedAt
  }
}

function createStyleResourceRecord(style: LiteWikiUserStyleEntity): Resource {
  return {
    id: createComponentResourceId(style.path),
    content: { mimeType: style.contentType, data: style.source },
    fields: {
      resourceType: 'style',
      ...(style.order !== undefined ? { order: style.order } : {}),
      title: style.path
    },
    createdAt: style.createdAt,
    updatedAt: style.updatedAt
  }
}

export function readDocumentResourceRecord(
  record: Resource,
  index = 0
): Omit<LiteWikiDocument, 'canonicalPath'> | null {
  if (!isTextMimeType(record.content.mimeType) || record.fields.resourceType !== 'document') return null
  const title = typeof record.fields.title === 'string' ? normalizeDocumentTitle(record.fields.title) : null
  const slug = typeof record.fields.slug === 'string' ? createDocumentSlug(record.fields.slug) : null
  const parentId =
    record.fields.parentId === null || typeof record.fields.parentId === 'string' ? record.fields.parentId : undefined
  if (!title || !slug || parentId === undefined) {
    throw new Error(`Document resource [${index}] is missing title, slug, or parentId.`)
  }
  return {
    contentType: isDocumentContentType(record.content.mimeType) ? record.content.mimeType : 'text/markdown',
    createdAt: record.createdAt ?? fallbackTimestamp,
    id: record.id,
    kind: 'document',
    parentId,
    source: record.content.data,
    title,
    updatedAt: record.updatedAt ?? fallbackTimestamp,
    slug
  }
}

export function readComponentResourceRecord(record: Resource): LiteWikiUserComponentEntity | null {
  if (!isTextMimeType(record.content.mimeType) || record.fields.resourceType !== 'component') return null
  const path = typeof record.fields.title === 'string' ? parseValidPath(record.fields.title, createComponentPath) : null
  if (!path) return null
  const order = normalizeOrder(record.fields.order)
  return {
    contentType:
      record.content.mimeType === 'text/jsx' || record.content.mimeType === 'text/tsx'
        ? record.content.mimeType
        : 'text/tsx',
    createdAt: record.createdAt ?? fallbackTimestamp,
    id: record.id,
    kind: 'component',
    ...(order !== undefined ? { order } : {}),
    path,
    previewSource: typeof record.fields.previewSource === 'string' ? record.fields.previewSource : '',
    source: record.content.data,
    title: path,
    updatedAt: record.updatedAt ?? fallbackTimestamp
  }
}

export function readStyleResourceRecord(record: Resource): LiteWikiUserStyleEntity | null {
  if (
    !isTextMimeType(record.content.mimeType) ||
    record.fields.resourceType !== 'style' ||
    record.content.mimeType !== 'text/css'
  )
    return null
  const path =
    typeof record.fields.title === 'string' ? parseValidPath(record.fields.title, createLocalStylePath) : null
  if (!path) return null
  const order = normalizeOrder(record.fields.order)
  return {
    contentType: 'text/css' as const,
    createdAt: record.createdAt ?? fallbackTimestamp,
    id: record.id,
    kind: 'style',
    ...(order !== undefined ? { order } : {}),
    path,
    source: record.content.data,
    title: path,
    updatedAt: record.updatedAt ?? fallbackTimestamp
  }
}

function parseValidPath(value: string, create: (path: string) => string): string | null {
  try {
    return create(value)
  } catch {
    return null
  }
}
