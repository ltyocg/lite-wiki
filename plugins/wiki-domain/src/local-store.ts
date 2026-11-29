import { isTextMimeType, type Resource, type StoreReader, type StoreWriter } from '@lite-wiki/core'
import { documentsBundleId } from './content-bundles.ts'
import { normalizeOrder } from './document-model.ts'
import { createDocumentSlug, normalizeDocumentTitle } from './document-paths.ts'
import type {
  LiteWikiDocumentContentType,
  LiteWikiUserComponentContentType,
  LiteWikiUserStyleContentType
} from './wiki-content.ts'
import {
  assertUniqueContentPaths,
  createComponentPath,
  createComponentResourceId,
  createDirectoryPath,
  createLocalStylePath
} from './wiki-paths.ts'

/** 工作区实体模型；由下方 Resource 记录读写函数产出和回收。 */
type LiteWikiBaseEntity = {
  createdAt: string
  /**
   * Store 中的 ResourceId：文档是 22 位 base62 随机串（位于 documents Bundle），
   * 组件/样式由内容路径派生（`$:/components/<路径>`，顶层松散资源）。
   */
  id: string
  order?: number
  source: string
  system?: boolean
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

export type LiteWikiUserComponentEntity = LiteWikiBaseEntity & {
  contentType: LiteWikiUserComponentContentType
  kind: 'component'
  /** 组件路径；与 title 一致，层级由路径段派生。 */
  path: string
  previewSource: string
}

export type LiteWikiUserStyleEntity = LiteWikiBaseEntity & {
  contentType: LiteWikiUserStyleContentType
  kind: 'style'
  /** 样式路径；与 title 一致，层级由路径段派生。 */
  path: string
}

export type LiteWikiFile = LiteWikiUserComponentEntity | LiteWikiUserStyleEntity
export type LiteWikiEntity = LiteWikiDocument | LiteWikiFile
export type LiteWikiDirectory = Pick<LiteWikiBaseEntity, 'id' | 'order' | 'createdAt' | 'updatedAt'> & {
  kind: 'directory'
  path: string
}

const managedResourceTypes = new Set(['document', 'component', 'style', 'directory'])

export function readWorkspaceResources(resourceStore: StoreReader): Resource[] {
  return resourceStore
    .listResources()
    .filter(
      (record) => typeof record.fields.resourceType === 'string' && managedResourceTypes.has(record.fields.resourceType)
    )
    .filter((record) => isTextMimeType(record.content.mimeType))
    .toSorted((left, right) => left.id.localeCompare(right.id))
}

export function syncWorkspaceResources(
  resourceStore: StoreReader & StoreWriter,
  options: {
    documents: readonly LiteWikiDocument[]
    userComponents: readonly LiteWikiUserComponentEntity[]
    userStyles: readonly LiteWikiUserStyleEntity[]
    userDirectories: readonly LiteWikiDirectory[]
  }
): void {
  assertUniqueContentPaths([
    ...options.userComponents.map((component) => component.path),
    ...options.userStyles.map((style) => style.path),
    ...options.userDirectories.map((directory) => directory.path)
  ])
  syncManagedBundle(
    resourceStore,
    documentsBundleId,
    'documents',
    ['document'],
    options.documents.map(createDocumentResourceRecord)
  )
  syncLooseResources(
    resourceStore,
    ['component', 'style', 'directory'],
    [
      ...options.userComponents.map(createComponentResourceRecord),
      ...options.userStyles.map(createStyleResourceRecord),
      ...options.userDirectories.map(createDirectoryResourceRecord)
    ]
  )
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
    createdAt: record.createdAt ?? '2026-05-19T00:00:00.000Z',
    updatedAt: record.updatedAt ?? '2026-05-19T00:00:00.000Z'
  }
}

/** 组件和样式是 Store 顶层的松散 Resource，不归入任何 Bundle。 */
function syncLooseResources(
  resourceStore: StoreReader & StoreWriter,
  resourceTypes: readonly string[],
  nextRecords: Resource[]
): void {
  const nextIds = new Set(nextRecords.map((record) => record.id))
  const currentIds = resourceStore
    .listResources()
    .filter(
      (record) => typeof record.fields.resourceType === 'string' && resourceTypes.includes(record.fields.resourceType)
    )
    .map((record) => record.id)
  for (const id of currentIds) {
    if (!nextIds.has(id)) resourceStore.deleteResource(id)
  }
  for (const record of nextRecords) {
    resourceStore.writeResource(record.id, {
      content: record.content,
      fields: record.fields,
      ...(record.createdAt !== undefined ? { createdAt: record.createdAt } : {}),
      ...(record.updatedAt !== undefined ? { updatedAt: record.updatedAt } : {})
    })
  }
}

function syncManagedBundle(
  resourceStore: StoreReader & StoreWriter,
  bundleId: string,
  bundleType: string,
  resourceTypes: readonly string[],
  nextRecords: Resource[]
): void {
  if (nextRecords.length > 0 && resourceStore.getBundle(bundleId) === null) {
    resourceStore.writeBundle(bundleId, { bundleType, entries: [] })
  }
  const nextIds = new Set(nextRecords.map((record) => record.id))
  const currentIds = resourceStore
    .listResources()
    .filter(
      (record) => typeof record.fields.resourceType === 'string' && resourceTypes.includes(record.fields.resourceType)
    )
    .map((record) => record.id)
  for (const id of currentIds) {
    if (!nextIds.has(id)) resourceStore.deleteResource(id)
  }
  for (const record of nextRecords) {
    const write = {
      content: record.content,
      fields: record.fields,
      ...(record.createdAt !== undefined ? { createdAt: record.createdAt } : {}),
      ...(record.updatedAt !== undefined ? { updatedAt: record.updatedAt } : {})
    }
    if (resourceStore.getResourceVersions(record.id).length > 0) {
      resourceStore.writeResource(record.id, write)
    } else {
      resourceStore.addResourceToBundle(bundleId, { id: record.id, ...write })
    }
  }
}

function createDocumentResourceRecord(document: LiteWikiDocument): Resource {
  return {
    id: document.id,
    content: { mimeType: document.contentType, data: document.source },
    fields: {
      contentType: document.contentType,
      ...(document.order !== undefined ? { order: document.order } : {}),
      parentId: document.parentId,
      resourceType: 'document',
      slug: document.slug,
      ...(document.system ? { system: true } : {}),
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
      ...(component.system ? { system: true } : {}),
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
      ...(style.system ? { system: true } : {}),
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
  const order = normalizeOrder(record.fields.order)
  return {
    contentType: record.content.mimeType === 'text/mdx' ? 'text/mdx' : 'text/markdown',
    createdAt: record.createdAt ?? '2026-05-19T00:00:00.000Z',
    id: record.id,
    kind: 'document',
    ...(order !== undefined ? { order } : {}),
    parentId,
    source: record.content.data,
    ...(record.fields.system === true ? { system: true } : {}),
    title,
    updatedAt: record.updatedAt ?? '2026-05-19T00:00:00.000Z',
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
    createdAt: record.createdAt ?? '2026-05-19T00:00:00.000Z',
    id: record.id,
    kind: 'component',
    ...(order !== undefined ? { order } : {}),
    path,
    previewSource: typeof record.fields.previewSource === 'string' ? record.fields.previewSource : '',
    source: record.content.data,
    ...(record.fields.system === true ? { system: true } : {}),
    title: path,
    updatedAt: record.updatedAt ?? '2026-05-19T00:00:00.000Z'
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
    createdAt: record.createdAt ?? '2026-05-19T00:00:00.000Z',
    id: record.id,
    kind: 'style',
    ...(order !== undefined ? { order } : {}),
    path,
    source: record.content.data,
    ...(record.fields.system === true ? { system: true } : {}),
    title: path,
    updatedAt: record.updatedAt ?? '2026-05-19T00:00:00.000Z'
  }
}

function parseValidPath(value: string, create: (path: string) => string): string | null {
  try {
    return create(value)
  } catch {
    return null
  }
}
