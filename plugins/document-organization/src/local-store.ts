import type { ResourceRecord, ResourceStore } from '@lite-wiki/core'
import { assertDocumentId } from '@lite-wiki/wiki-domain/document-id.ts'
import type { LiteWikiUserComponentEntity, LiteWikiUserStyleEntity } from '@lite-wiki/wiki-domain/types.ts'
import { createLocalComponentFilePath } from '@lite-wiki/wiki-domain/wiki-paths.ts'
import { createDocumentSlug, normalizeDocumentTitle } from './document-paths.ts'
import type { OrganizedDocument, StoredVariableResource } from './types.ts'

const managedResourceTypes = new Set(['document', 'component', 'style', 'variable'])

export function readWorkspaceResources(resourceStore: ResourceStore): ResourceRecord[] {
  return resourceStore
    .list()
    .filter(
      (metadata) =>
        typeof metadata.fields.resourceType === 'string' && managedResourceTypes.has(metadata.fields.resourceType),
    )
    .flatMap((metadata) => {
      const record = resourceStore.read(metadata.id)
      return record?.content.kind === 'text' ? [record] : []
    })
    .sort((left, right) => left.id.localeCompare(right.id))
}

export function syncWorkspaceResources(
  resourceStore: ResourceStore,
  options: {
    documents: readonly OrganizedDocument[]
    userComponents: readonly LiteWikiUserComponentEntity[]
    userStyles: readonly LiteWikiUserStyleEntity[]
    varFiles: readonly StoredVariableResource[]
  },
): void {
  const nextRecords = [
    ...options.documents.map(createDocumentResourceRecord),
    ...options.userComponents.map(createComponentResourceRecord),
    ...options.userStyles.map(createStyleResourceRecord),
    ...options.varFiles.map(createVariableResourceRecord),
  ]
  const nextIds = new Set(nextRecords.map((record) => record.id))

  resourceStore.transaction((store) => {
    for (const record of readWorkspaceResources(store)) {
      if (!nextIds.has(record.id)) store.delete(record.id)
    }

    for (const record of nextRecords) {
      const current = store.read(record.id)
      if (sameResourceRecord(current, record)) continue
      store.write(record.id, {
        content: record.content,
        fields: record.fields,
        persistence: 'document',
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      })
    }
  })
}

function createDocumentResourceRecord(document: OrganizedDocument): ResourceRecord {
  return {
    id: document.id,
    content: { kind: 'text', mimeType: document.contentType, text: document.source },
    fields: {
      contentType: document.contentType,
      documentId: document.id,
      parentId: document.parentId,
      resourceType: 'document',
      slug: document.slug,
      ...(document.system ? { system: true } : {}),
      title: document.title,
    },
    origin: { kind: 'user' },
    persistence: 'document',
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
  }
}

function createComponentResourceRecord(component: LiteWikiUserComponentEntity): ResourceRecord {
  return {
    id: createLocalComponentFilePath(component.path),
    content: { kind: 'text', mimeType: component.contentType, text: component.source },
    fields: {
      resourceType: 'component',
      ...(component.previewSource.trim() !== '' ? { previewSource: component.previewSource } : {}),
      ...(component.system ? { system: true } : {}),
      title: component.title,
    },
    origin: { kind: 'user' },
    persistence: 'document',
    createdAt: component.createdAt,
    updatedAt: component.updatedAt,
  }
}

function createStyleResourceRecord(style: LiteWikiUserStyleEntity): ResourceRecord {
  return {
    id: style.path,
    content: { kind: 'text', mimeType: style.contentType, text: style.source },
    fields: {
      resourceType: 'style',
      ...(style.system ? { system: true } : {}),
      title: style.title,
    },
    origin: { kind: 'user' },
    persistence: 'document',
    createdAt: style.createdAt,
    updatedAt: style.updatedAt,
  }
}

function createVariableResourceRecord(record: StoredVariableResource): ResourceRecord {
  if (record.content.kind !== 'text') throw new Error(`变量资源必须是文本：${record.id}`)
  return {
    ...structuredClone(record),
    fields: { ...record.fields, resourceType: 'variable' },
    origin: { kind: 'user' },
    persistence: 'document',
  }
}

function sameResourceRecord(left: ResourceRecord | null, right: ResourceRecord): boolean {
  return Boolean(
    left &&
    left.content.kind === right.content.kind &&
    left.content.mimeType === right.content.mimeType &&
    left.content.kind === 'text' &&
    right.content.kind === 'text' &&
    left.content.text === right.content.text &&
    JSON.stringify(left.fields) === JSON.stringify(right.fields) &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt,
  )
}

export function readDocumentResourceRecord(record: ResourceRecord, index = 0) {
  if (record.content.kind !== 'text' || record.fields.resourceType !== 'document') return null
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
    source: record.content.text,
    ...(record.fields.system === true ? { system: true } : {}),
    title,
    updatedAt: record.updatedAt ?? '2026-05-19T00:00:00.000Z',
    slug,
  }
}

export function readComponentResourceRecord(record: ResourceRecord) {
  if (record.content.kind !== 'text' || record.fields.resourceType !== 'component') return null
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
    source: record.content.text,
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
    record.content.kind !== 'text' ||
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
    source: record.content.text,
    ...(record.fields.system === true ? { system: true } : {}),
    title: record.id.split('/').at(-1) ?? record.id,
    updatedAt: record.updatedAt ?? '2026-05-19T00:00:00.000Z',
  }
}
