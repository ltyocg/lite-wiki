import type {
  LiteWikiDocument,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '@lite-wiki/wiki-domain/types.ts'
import {
  createLocalComponentFilePath,
  parseLocalComponentFilePath,
  parseLocalStyleFilePath,
} from '@lite-wiki/wiki-domain/wiki-paths.ts'
import {
  type ApplicationResourceEntry,
  applicationResourcesSchemaVersion,
  applicationResourcesStoreName,
} from '../../kernel/index.ts'

const defaultSeedTimestamp = '2026-05-19T00:00:00.000Z'
const localDocsFilePath = 'lw://state/workspace/documents.json'
const localHomeResourcePrefix = 'lw://home/'
const workspaceFormat = 'lite-wiki'
const workspaceSchemaVersion = 2

export type { ApplicationResourceEntry } from '../../kernel/index.ts'

type StoredVarFile = Pick<ApplicationResourceEntry, 'attributes' | 'path' | 'text' | 'type'>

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
