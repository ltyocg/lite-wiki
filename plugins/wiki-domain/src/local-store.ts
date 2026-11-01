import { isTextMimeType, type Resource, type StoreReader, type StoreWriter } from '@lite-wiki/core'
import { componentsBundleId, documentsBundleId } from './content-bundles.ts'
import { createDocumentSlug, normalizeDocumentTitle } from './document-paths.ts'
import { assertWikiEntityId } from './entity-id.ts'
import type { LiteWikiDocument, LiteWikiUserComponentEntity, LiteWikiUserStyleEntity } from './types.ts'
import { assertUniqueContentPaths, createComponentPath, createLocalStylePath } from './wiki-paths.ts'

const managedResourceTypes = new Set(['document', 'component', 'style'])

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
  }
): void {
  assertUniqueContentPaths([
    ...options.userComponents.map((component) => component.path),
    ...options.userStyles.map((style) => style.path)
  ])
  syncManagedBundle(
    resourceStore,
    documentsBundleId,
    'documents',
    ['document'],
    options.documents.map(createDocumentResourceRecord)
  )
  syncManagedBundle(
    resourceStore,
    componentsBundleId,
    'components',
    ['component', 'style'],
    [...options.userComponents.map(createComponentResourceRecord), ...options.userStyles.map(createStyleResourceRecord)]
  )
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
    if (resourceStore.getResourceVersions(record.id).length > 0) {
      resourceStore.writeResource(record.id, {
        content: record.content,
        fields: record.fields,
        ...(record.createdAt !== undefined ? { createdAt: record.createdAt } : {}),
        ...(record.updatedAt !== undefined ? { updatedAt: record.updatedAt } : {})
      })
    } else {
      resourceStore.addResourceToBundle(bundleId, {
        id: record.id,
        content: record.content,
        fields: record.fields,
        ...(record.createdAt !== undefined ? { createdAt: record.createdAt } : {}),
        ...(record.updatedAt !== undefined ? { updatedAt: record.updatedAt } : {})
      })
    }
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
      ...(document.system ? { system: true } : {}),
      title: document.title
    },
    createdAt: document.createdAt,
    updatedAt: document.updatedAt
  }
}

function createComponentResourceRecord(component: LiteWikiUserComponentEntity): Resource {
  return {
    id: component.id,
    content: { mimeType: component.contentType, data: component.source },
    fields: {
      resourceType: 'component',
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
    id: style.id,
    content: { mimeType: style.contentType, data: style.source },
    fields: {
      resourceType: 'style',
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
  assertWikiEntityId(record.id, `文档资源[${index}]`)
  const title = typeof record.fields.title === 'string' ? normalizeDocumentTitle(record.fields.title) : null
  const slug = typeof record.fields.slug === 'string' ? createDocumentSlug(record.fields.slug) : null
  const parentId =
    record.fields.parentId === null || typeof record.fields.parentId === 'string' ? record.fields.parentId : undefined
  if (!title || !slug || parentId === undefined) throw new Error(`文档资源[${index}] 缺少 title、slug 或 parentId。`)
  if (parentId !== null) assertWikiEntityId(parentId, `文档资源[${index}].parentId`)
  return {
    contentType: record.content.mimeType === 'text/mdx' ? 'text/mdx' : 'text/markdown',
    createdAt: record.createdAt ?? '2026-05-19T00:00:00.000Z',
    id: record.id,
    kind: 'document',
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
  return {
    contentType:
      record.content.mimeType === 'text/jsx' || record.content.mimeType === 'text/tsx'
        ? record.content.mimeType
        : 'text/tsx',
    createdAt: record.createdAt ?? '2026-05-19T00:00:00.000Z',
    id: record.id,
    kind: 'component',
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
  return {
    contentType: 'text/css' as const,
    createdAt: record.createdAt ?? '2026-05-19T00:00:00.000Z',
    id: record.id,
    kind: 'style',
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
