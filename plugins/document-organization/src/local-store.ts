import type { ResourceStore } from '@lite-wiki/core'
import type { ApplicationResourceEntry } from '@lite-wiki/core/application'
import { assertDocumentId } from '@lite-wiki/wiki-domain/document-id.ts'
import type {
  LiteWikiUserComponentEntity,
  LiteWikiUserComponentSeed,
  LiteWikiUserStyleEntity,
  LiteWikiUserStyleSeed,
} from '@lite-wiki/wiki-domain/types.ts'
import {
  createComponentPath,
  createLocalComponentFilePath,
  createLocalStylePath,
  parseLocalComponentFilePath,
  parseLocalStyleFilePath,
} from '@lite-wiki/wiki-domain/wiki-paths.ts'
import { createDocumentSlug, normalizeDocumentTitle } from './document-paths.ts'
import type {
  OrganizationWorkspaceSeeds,
  OrganizedDocument,
  OrganizedDocumentSeed,
  StoredVariableResource,
} from './types.ts'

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

export function readWorkspaceSeeds(resourceStore: ResourceStore): OrganizationWorkspaceSeeds {
  const files = listTextResourceEntries(resourceStore)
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

export function syncWorkspaceResourceEntries(
  resourceStore: ResourceStore,
  options: {
    documents: readonly OrganizedDocument[]
    userComponents: readonly LiteWikiUserComponentEntity[]
    userStyles: readonly LiteWikiUserStyleEntity[]
    varFiles: readonly StoredVariableResource[]
  },
): void {
  const nextEntries = createManagedApplicationResourceEntries(options)
  const nextPaths = new Set(nextEntries.map((entry) => entry.path))
  const currentEntries = resourceStore
    .list()
    .map((metadata) => metadata.address.canonicalUri)
    .filter(isManagedApplicationResourceEntry)

  for (const path of currentEntries) {
    if (!nextPaths.has(path)) resourceStore.delete(path)
  }

  for (const entry of nextEntries) {
    const currentContent = resourceStore.read(entry.path)
    const currentMetadata = resourceStore.stat(entry.path)
    if (
      currentContent?.kind === 'text' &&
      currentContent.text === entry.text &&
      currentContent.mimeType === entry.type &&
      currentMetadata?.createdAt === entry.createdAt &&
      currentMetadata?.updatedAt === entry.updatedAt &&
      JSON.stringify(currentMetadata?.attributes ?? {}) === JSON.stringify(entry.attributes ?? {})
    ) {
      continue
    }

    resourceStore.write(
      entry.path,
      { kind: 'text', mimeType: entry.type, text: entry.text },
      {
        attributes: entry.attributes,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      },
    )
  }
}

function listTextResourceEntries(resourceStore: ResourceStore): ApplicationResourceEntry[] {
  return resourceStore.list().flatMap((metadata) => {
    const content = resourceStore.read(metadata.address)
    if (!content || content.kind !== 'text') return []
    return [
      {
        attributes: metadata.attributes,
        createdAt: metadata.createdAt,
        path: metadata.address.canonicalUri,
        text: content.text,
        type: content.mimeType,
        updatedAt: metadata.updatedAt,
      },
    ]
  })
}

function createManagedApplicationResourceEntries(options: {
  documents: readonly OrganizedDocument[]
  userComponents: readonly LiteWikiUserComponentEntity[]
  userStyles: readonly LiteWikiUserStyleEntity[]
  varFiles: readonly StoredVariableResource[]
}): ApplicationResourceEntry[] {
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
      attributes: { resourceType: 'document' },
      text: JSON.stringify({ format: workspaceFormat, schemaVersion: workspaceSchemaVersion, documents }, null, 2),
      type: 'application/json',
      updatedAt: docsUpdatedAt,
    },
    ...options.userComponents.map((component) => ({
      createdAt: component.createdAt,
      path: createLocalComponentFilePath(component.path),
      attributes: {
        resourceType: 'component',
        ...(component.previewSource.trim() !== '' ? { previewSource: component.previewSource } : {}),
        title: component.title,
      },
      text: component.source,
      type: component.contentType,
      updatedAt: component.updatedAt,
    })),
    ...options.userStyles.map((style) => ({
      createdAt: style.createdAt,
      path: style.path,
      attributes: { resourceType: 'style', title: style.title },
      text: style.source,
      type: style.contentType,
      updatedAt: style.updatedAt,
    })),
    ...options.varFiles.map((file) => ({
      path: file.path,
      attributes: { ...(file.attributes ?? {}), resourceType: file.attributes?.resourceType ?? 'variable' },
      text: file.text,
      type: file.type,
    })),
  ]
}

function isManagedApplicationResourceEntry(path: string): boolean {
  return (
    path === localDocsFilePath ||
    parseLocalComponentFilePath(path) !== null ||
    parseLocalStyleFilePath(path) !== null ||
    (path.startsWith(localHomeResourcePrefix) && path.endsWith('.json'))
  )
}

function readDocumentSeeds(files: readonly ApplicationResourceEntry[]): OrganizedDocumentSeed[] {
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

function normalizeDocumentSeed(record: unknown, index: number): OrganizedDocumentSeed {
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
