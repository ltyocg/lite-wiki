import { isTextMimeType, type ResourceEntry, type ResourceRecord, type ResourceWorkspaceStore } from '@lite-wiki/core'
import { assertDocumentId } from '@lite-wiki/wiki-domain/document-id.ts'
import type { LiteWikiUserComponentEntity, LiteWikiUserStyleEntity } from '@lite-wiki/wiki-domain/types.ts'
import { createLocalComponentFilePath } from '@lite-wiki/wiki-domain/wiki-paths.ts'
import type { OrganizedDocument } from './document-model.ts'
import { createDocumentSlug, normalizeDocumentTitle } from './document-paths.ts'

const managedResourceTypes = new Set(['document', 'component', 'style', 'variable'])

export function readWorkspaceResources(resourceStore: ResourceWorkspaceStore): ResourceRecord[] {
  return resourceStore
    .listRecords()
    .filter(
      (record) =>
        typeof record.fields.resourceType === 'string' && managedResourceTypes.has(record.fields.resourceType),
    )
    .filter((record) => isTextMimeType(record.content.mimeType))
    .toSorted((left, right) => left.id.localeCompare(right.id))
}

export function syncWorkspaceResources(
  resourceStore: ResourceWorkspaceStore,
  options: {
    documents: readonly OrganizedDocument[]
    userComponents: readonly LiteWikiUserComponentEntity[]
    userStyles: readonly LiteWikiUserStyleEntity[]
    varFiles: readonly ResourceRecord[]
  },
): void {
  const nextRecords = [
    ...options.documents.map(createDocumentResourceRecord),
    ...options.userComponents.map(createComponentResourceRecord),
    ...options.userStyles.map(createStyleResourceRecord),
    ...options.varFiles.map(createVariableResourceRecord),
  ]
  const currentWorkspaceIds = new Set(readWorkspaceResources(resourceStore).map((record) => record.id))
  const nextEntries = nextRecords.map(toResourceEntry)
  const unchangedIds = new Set(
    nextRecords
      .filter((record) => sameResourceRecord(resourceStore.getRecord(record.id), record))
      .map((record) => record.id),
  )
  const entriesToWrite = nextEntries.filter((entry) => !unchangedIds.has(entry.id))
  const entriesToKeep = [...currentWorkspaceIds]
    .filter((id) => unchangedIds.has(id))
    .map((id) => resourceStore.getRecord(id))
    .filter((record): record is ResourceRecord => record !== null)
    .map(toResourceEntry)

  resourceStore.setLooseEntries([...entriesToKeep, ...entriesToWrite])
}

function toResourceEntry(record: ResourceRecord): ResourceEntry {
  return {
    id: record.id,
    content: record.content,
    fields: record.fields,
    ...(record.createdAt !== undefined ? { createdAt: record.createdAt } : {}),
    ...(record.updatedAt !== undefined ? { updatedAt: record.updatedAt } : {}),
  }
}

function createDocumentResourceRecord(document: OrganizedDocument): ResourceRecord {
  return {
    id: document.id,
    content: { mimeType: document.contentType, data: document.source },
    fields: {
      contentType: document.contentType,
      documentId: document.id,
      parentId: document.parentId,
      resourceType: 'document',
      slug: document.slug,
      ...(document.system ? { system: true } : {}),
      title: document.title,
    },
    variant: 'original',
    editable: true,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
  }
}

function createComponentResourceRecord(component: LiteWikiUserComponentEntity): ResourceRecord {
  return {
    id: createLocalComponentFilePath(component.path),
    content: { mimeType: component.contentType, data: component.source },
    fields: {
      resourceType: 'component',
      ...(component.previewSource.trim() !== '' ? { previewSource: component.previewSource } : {}),
      ...(component.system ? { system: true } : {}),
      title: component.title,
    },
    variant: 'original',
    editable: true,
    createdAt: component.createdAt,
    updatedAt: component.updatedAt,
  }
}

function createStyleResourceRecord(style: LiteWikiUserStyleEntity): ResourceRecord {
  return {
    id: style.path,
    content: { mimeType: style.contentType, data: style.source },
    fields: {
      resourceType: 'style',
      ...(style.system ? { system: true } : {}),
      title: style.title,
    },
    variant: 'original',
    editable: true,
    createdAt: style.createdAt,
    updatedAt: style.updatedAt,
  }
}

function createVariableResourceRecord(record: ResourceRecord): ResourceRecord {
  if (!isTextMimeType(record.content.mimeType)) throw new Error(`变量资源必须是文本：${record.id}`)
  return {
    ...structuredClone(record),
    fields: { ...record.fields, resourceType: 'variable' },
    variant: 'original',
    editable: true,
  }
}

function sameResourceRecord(left: ResourceRecord | null, right: ResourceRecord): boolean {
  return Boolean(
    left &&
    left.content.mimeType === right.content.mimeType &&
    left.content.data === right.content.data &&
    JSON.stringify(left.fields) === JSON.stringify(right.fields) &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt,
  )
}

export function readDocumentResourceRecord(record: ResourceRecord, index = 0) {
  if (!isTextMimeType(record.content.mimeType) || record.fields.resourceType !== 'document') return null
  assertDocumentId(record.id, `文档资源[${index}]`)
  const title = typeof record.fields.title === 'string' ? normalizeDocumentTitle(record.fields.title) : null
  const slug = typeof record.fields.slug === 'string' ? createDocumentSlug(record.fields.slug) : null
  const parentId =
    record.fields.parentId === null || typeof record.fields.parentId === 'string' ? record.fields.parentId : undefined
  if (!title || !slug || parentId === undefined) throw new Error(`文档资源[${index}] 缺少 title、slug 或 parentId。`)
  if (parentId !== null) assertDocumentId(parentId, `文档资源[${index}].parentId`)
  return {
    contentType: record.content.mimeType === 'text/mdx' ? 'text/mdx' : 'text/markdown',
    createdAt: record.createdAt ?? '2026-05-19T00:00:00.000Z',
    id: record.id,
    parentId,
    source: record.content.data,
    ...(record.fields.system === true ? { system: true } : {}),
    title,
    updatedAt: record.updatedAt ?? '2026-05-19T00:00:00.000Z',
    slug,
  }
}

export function readComponentResourceRecord(record: ResourceRecord) {
  if (!isTextMimeType(record.content.mimeType) || record.fields.resourceType !== 'component') return null
  if (!/\.(jsx|tsx)$/i.test(record.id)) return null
  return {
    contentType:
      record.content.mimeType === 'text/jsx' || record.content.mimeType === 'text/tsx'
        ? record.content.mimeType
        : 'text/tsx',
    createdAt: record.createdAt ?? '2026-05-19T00:00:00.000Z',
    parent: null,
    path: record.id,
    previewSource: typeof record.fields.previewSource === 'string' ? record.fields.previewSource : '',
    source: record.content.data,
    ...(record.fields.system === true ? { system: true } : {}),
    title:
      typeof record.fields.title === 'string' && record.fields.title.trim() !== ''
        ? record.fields.title
        : record.id
            .split('/')
            .at(-1)!
            .replace(/\.(jsx|tsx)$/i, ''),
    updatedAt: record.updatedAt ?? '2026-05-19T00:00:00.000Z',
  }
}

export function readStyleResourceRecord(record: ResourceRecord) {
  if (
    !isTextMimeType(record.content.mimeType) ||
    record.fields.resourceType !== 'style' ||
    record.content.mimeType !== 'text/css'
  )
    return null
  if (!record.id.endsWith('.module.css')) return null
  return {
    contentType: 'text/css' as const,
    createdAt: record.createdAt ?? '2026-05-19T00:00:00.000Z',
    parent: null,
    path: record.id,
    source: record.content.data,
    ...(record.fields.system === true ? { system: true } : {}),
    title: record.id.split('/').at(-1) ?? record.id,
    updatedAt: record.updatedAt ?? '2026-05-19T00:00:00.000Z',
  }
}
