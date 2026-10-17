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

export function readWorkspaceResources(resourceStore: ResourceStore): OrganizationWorkspaceSeeds {
  const files = listTextResourceEntries(resourceStore)
  return {
    components: readComponentSeeds(files),
    documents: readDocumentSeeds(files),
    styles: readStyleSeeds(files),
  }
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
  const nextEntries = createManagedApplicationResourceEntries(options)
  const nextPaths = new Set(nextEntries.map((entry) => entry.path))
  const currentEntries = resourceStore
    .list()
    .filter((metadata) => isManagedResourceType(metadata.fields.resourceType))
    .map((metadata) => metadata.id)

  for (const path of currentEntries) {
    if (!nextPaths.has(path)) resourceStore.delete(path)
  }

  for (const entry of nextEntries) {
    const currentRecord = resourceStore.read(entry.path)
    const currentMetadata = resourceStore.stat(entry.path)
    if (
      currentRecord?.content.kind === 'text' &&
      currentRecord.content.text === entry.text &&
      currentRecord.content.mimeType === entry.type &&
      currentMetadata?.createdAt === entry.createdAt &&
      currentMetadata?.updatedAt === entry.updatedAt &&
      JSON.stringify(currentMetadata?.fields ?? {}) === JSON.stringify(entry.fields ?? {})
    ) {
      continue
    }

    resourceStore.write(
      entry.path,
      {
        content: { kind: 'text', mimeType: entry.type, text: entry.text },
        fields: entry.fields,
        persistence: 'document',
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      },
    )
  }
}

function listTextResourceEntries(resourceStore: ResourceStore): ApplicationResourceEntry[] {
  return resourceStore.list().flatMap((metadata) => {
    const record = resourceStore.read(metadata.id)
    if (!record || record.content.kind !== 'text') return []
    return [
      {
        fields: metadata.fields,
        createdAt: metadata.createdAt,
        path: metadata.id,
        text: record.content.text,
        type: record.content.mimeType,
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
  return [
    ...options.documents.map((document) => ({
      createdAt: document.createdAt,
      path: document.id,
      fields: {
        contentType: document.contentType,
        documentId: document.id,
        parentId: document.parentId,
        resourceType: 'document',
        slug: document.slug,
        ...(document.system ? { system: true } : {}),
        title: document.title,
      },
      text: document.source,
      type: document.contentType,
      updatedAt: document.updatedAt,
    })),
    ...options.userComponents.map((component) => ({
      createdAt: component.createdAt,
      path: createLocalComponentFilePath(component.path),
      fields: {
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
      fields: { resourceType: 'style', title: style.title },
      text: style.source,
      type: style.contentType,
      updatedAt: style.updatedAt,
    })),
    ...options.varFiles.map((file) => ({
      path: file.path,
      fields: { ...(file.fields ?? {}), resourceType: file.fields?.resourceType ?? 'variable' },
      text: file.text,
      type: file.type,
    })),
  ]
}

function isManagedResourceType(resourceType: unknown): boolean {
  return resourceType === 'document' || resourceType === 'component' || resourceType === 'style' || resourceType === 'variable'
}

function readDocumentSeeds(files: readonly ApplicationResourceEntry[]): OrganizedDocumentSeed[] {
  return files
    .filter((file) => file.fields?.resourceType === 'document')
    .map((file, index) => normalizeDocumentSeed(file, index))
}

function readComponentSeeds(files: readonly ApplicationResourceEntry[]): LiteWikiUserComponentSeed[] {
  return files
    .filter((file) => parseLocalComponentFilePath(file.path) !== null)
    .map((file) => normalizeComponentSeed(file))
    .filter((seed): seed is LiteWikiUserComponentSeed => seed !== null)
}

function readStyleSeeds(files: readonly ApplicationResourceEntry[]): LiteWikiUserStyleSeed[] {
  return files
    .filter((file) => file.type === 'text/css' && parseLocalStyleFilePath(file.path) !== null)
    .map((file) => normalizeStyleSeed(file))
    .filter((seed): seed is LiteWikiUserStyleSeed => seed !== null)
}

function normalizeDocumentSeed(file: ApplicationResourceEntry, index: number): OrganizedDocumentSeed {
    const fields = file.fields ?? {}
  assertDocumentId(file.path, `文档资源[${index}]`)
  const slug = typeof fields.slug === 'string' ? createDocumentSlug(fields.slug) : null
  const title = typeof fields.title === 'string' ? normalizeDocumentTitle(fields.title) : null
  const source = file.text
  if (!slug || !title || source === null) {
    throw new Error(`文档资源[${index}] 缺少 title 或 slug。`)
  }

  const parentId =
    fields.parentId === null ? null : typeof fields.parentId === 'string' ? fields.parentId : undefined
  if (parentId !== null && parentId !== undefined) assertDocumentId(parentId, `文档资源[${index}].parentId`)
  if (parentId === undefined) {
    throw new Error(`文档资源[${index}] 缺少 parentId。`)
  }

  return {
    contentType:
      file.type === 'text/markdown' || file.type === 'text/mdx'
        ? file.type
        : undefined,
    createdAt: file.createdAt ?? defaultSeedTimestamp,
    id: file.path,
    parentId,
    source,
    ...(fields.system === true ? { system: true } : {}),
    title,
    updatedAt: file.updatedAt ?? defaultSeedTimestamp,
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
    previewSource: typeof file.fields?.previewSource === 'string' ? file.fields.previewSource : '',
    source: file.text,
    system: true,
    title:
      typeof file.fields?.title === 'string' && file.fields.title.trim() !== ''
        ? file.fields.title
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
