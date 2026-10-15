import {
  type ApplicationResourceEntry,
  applicationResourcesSchemaVersion,
  applicationResourcesStoreName,
} from '../../kernel/index.ts'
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

const defaultSeedTimestamp = '2026-05-19T00:00:00.000Z'
const localDocsFilePath = 'lw://state/workspace/documents.json'
const localHomeResourcePrefix = 'lw://home/'
const workspaceFormat = 'lite-wiki'
const workspaceSchemaVersion = 2

export type { ApplicationResourceEntry } from '../../kernel/index.ts'

type StoredVarFile = Pick<ApplicationResourceEntry, 'attributes' | 'path' | 'text' | 'type'>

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
  const files = readApplicationResourceEntries()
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

export function readApplicationResourceEntries(): ApplicationResourceEntry[] {
  const scriptElement = [...document.scripts].find(
    (element) => element.type === 'application/json' && element.dataset.liteWikiStore === applicationResourcesStoreName,
  )

  if (!scriptElement) throw new Error('未找到 LiteWiki 应用资源包，无法读取本地内容种子。')
  if (scriptElement.dataset.schemaVersion !== String(applicationResourcesSchemaVersion)) {
    throw new Error(`不支持的 LiteWiki 应用资源包版本：${scriptElement.dataset.schemaVersion ?? 'unknown'}`)
  }

  const parsedValue = JSON.parse(scriptElement.textContent ?? '{}') as unknown
  if (!parsedValue || typeof parsedValue !== 'object') throw new Error('LiteWiki 应用资源包格式无效。')
  const candidate = parsedValue as { entries?: unknown; schemaVersion?: unknown }
  if (candidate.schemaVersion !== applicationResourcesSchemaVersion || !Array.isArray(candidate.entries)) {
    throw new Error('LiteWiki 应用资源包内容无效。')
  }
  return candidate.entries as ApplicationResourceEntry[]
}

export function replaceManagedApplicationResourceEntries(
  entries: ApplicationResourceEntry[],
  options: {
    documents: LiteWikiDocument[]
    userComponents: LiteWikiUserComponentEntity[]
    userStyles: LiteWikiUserStyleEntity[]
    varFiles: StoredVarFile[]
  },
): ApplicationResourceEntry[] {
  return [
    ...entries.filter((entry) => !isManagedApplicationResourceEntry(entry.path)),
    ...createManagedApplicationResourceEntries(options),
  ].sort((left, right) => left.path.localeCompare(right.path))
}

export function serializeApplicationResources(entries: ApplicationResourceEntry[]): string {
  return JSON.stringify({ entries, schemaVersion: applicationResourcesSchemaVersion }).replace(/</g, '\\u003C')
}

function readDocumentSeeds(files: ApplicationResourceEntry[]) {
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

function readComponentSeeds(files: ApplicationResourceEntry[]) {
  return files
    .filter((file) => file.path.startsWith(localHomeResourcePrefix) && /\.(jsx|tsx)$/i.test(file.path))
    .map((file) => normalizeComponentSeed(file))
    .filter((seed): seed is NonNullable<typeof seed> => seed !== null)
}

function readStyleSeeds(files: ApplicationResourceEntry[]) {
  return files
    .filter((file) => file.path.startsWith(localHomeResourcePrefix) && file.type === 'text/css')
    .map((file) => normalizeStyleSeed(file))
    .filter((seed): seed is NonNullable<typeof seed> => seed !== null)
}

function normalizeDocumentSeed(record: unknown, index: number) {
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
  if (parentId !== null && parentId !== undefined) {
    assertDocumentId(parentId, `documents[${index}].parentId`)
  }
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

function normalizeComponentSeed(file: ApplicationResourceEntry) {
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

function normalizeStyleSeed(file: ApplicationResourceEntry) {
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

function createManagedApplicationResourceEntries(options: {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
  varFiles: StoredVarFile[]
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
