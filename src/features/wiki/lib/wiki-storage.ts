import type {TFunction} from 'i18next'
import i18n from '../../../core/i18n.ts'
import type {InitialWorkspaceState, LiteWikiDocument, LiteWikiDocumentSeed, LiteWikiEntityPath, LiteWikiUserComponentEntity, LiteWikiUserComponentSeed, WorkspaceSeeds} from '../types.ts'
import {normalizeComponentContentType, normalizeDocumentContentType} from './wiki-content.ts'
import {createDocumentPath, parseComponentReference, parseDocumentReference} from './wiki-paths.ts'

const legacyRuntimeIndexDocumentTitle = '运行时索引'

type StoredDocument = {
  contentType?: string
  createdAt: string
  parent: string | null
  source: string
  system?: boolean
  title: string
  updatedAt: string
}

type StoredComponent = {
  contentType?: string
  createdAt: string
  parent: string | null
  path: string
  source: string
  system?: boolean
  title: string
  updatedAt: string
}

type StoredWorkspace = {
  documents?: StoredDocument[]
  userComponents?: StoredComponent[]
}

export function createInitialWorkspace(
  storageKey: string,
  seeds: WorkspaceSeeds,
): InitialWorkspaceState {
  const workspace = loadWorkspace(storageKey, seeds)
  const openEntityPaths = getInitialOpenEntityPaths(workspace.documents, workspace.userComponents)

  return {
    activeEntityPath:
      openEntityPaths[0] ??
      workspace.documents[0]?.path ??
      workspace.userComponents[0]?.path ??
      null,
    documents: workspace.documents,
    openEntityPaths,
    userComponents: workspace.userComponents,
  }
}

export function suggestUntitledTitle(t: TFunction): string {
  return t('newEntryTitleBase')
}

export function suggestUntitledComponentTitle(t: TFunction): string {
  return t('newComponentTitleBase')
}

export function persistWorkspace(
  storageKey: string,
  options: {
    documents: LiteWikiDocument[]
    userComponents: LiteWikiUserComponentEntity[]
  },
) {
  const serializedWorkspace: StoredWorkspace = {
    documents: options.documents.map((document) => ({
      contentType: document.contentType,
      createdAt: document.createdAt,
      parent: document.parent,
      source: document.source,
      ...(document.system ? { system: true } : {}),
      title: document.title,
      updatedAt: document.updatedAt,
    })),
    userComponents: options.userComponents.map((component) => ({
      contentType: component.contentType,
      createdAt: component.createdAt,
      parent: component.parent,
      path: component.path,
      source: component.source,
      ...(component.system ? { system: true } : {}),
      title: component.title,
      updatedAt: component.updatedAt,
    })),
  }

  window.localStorage.setItem(storageKey, JSON.stringify(serializedWorkspace))
}

function loadWorkspace(
  storageKey: string,
  seeds: WorkspaceSeeds,
): {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
} {
  const storedValue = window.localStorage.getItem(storageKey)
  if (storedValue) {
    try {
      const parsedValue = JSON.parse(storedValue) as unknown
      const normalizedWorkspace = normalizeWorkspace(parsedValue)
      if (normalizedWorkspace) {
        return mergeMissingSeedWorkspace(normalizedWorkspace, seeds)
      }
    } catch (error) {
      console.warn(i18n.t('readLocalDraftsFailed', { key: storageKey }), error)
    }
  }

  return mergeMissingSeedWorkspace(
    {
      documents: [],
      userComponents: [],
    },
    seeds,
  )
}

function normalizeWorkspace(value: unknown): {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
} | null {
  if (!value || typeof value !== 'object') return null

  const candidate = value as StoredWorkspace
  const documents = Array.isArray(candidate.documents)
    ? candidate.documents
        .map(normalizeDocument)
        .filter((document): document is LiteWikiDocument => document !== null)
        .filter((document) => !isLegacyRuntimeIndexDocument(document))
    : []
  const userComponents = Array.isArray(candidate.userComponents)
    ? candidate.userComponents
        .map(normalizeUserComponent)
        .filter((component): component is LiteWikiUserComponentEntity => component !== null)
    : []

  return {
    documents,
    userComponents,
  }
}

function buildSeedWorkspace(seeds: WorkspaceSeeds): {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
} {
  return {
    documents: seeds.documents.map((seed) => normalizeSeedDocument(seed)),
    userComponents: (seeds.components ?? []).map((seed) => normalizeSeedUserComponent(seed)),
  }
}

function mergeMissingSeedWorkspace(
  workspace: {
    documents: LiteWikiDocument[]
    userComponents: LiteWikiUserComponentEntity[]
  },
  seeds: WorkspaceSeeds,
): {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
} {
  const seedWorkspace = buildSeedWorkspace(seeds)
  const knownDocumentPaths = new Set(workspace.documents.map((document) => document.path))
  const knownComponentPaths = new Set(workspace.userComponents.map((component) => component.path))

  return {
    documents: [
      ...workspace.documents,
      ...seedWorkspace.documents.filter((document) => !knownDocumentPaths.has(document.path)),
    ],
    userComponents: [
      ...workspace.userComponents,
      ...seedWorkspace.userComponents.filter(
        (component) => !knownComponentPaths.has(component.path),
      ),
    ],
  }
}

function getInitialOpenEntityPaths(
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[],
): LiteWikiEntityPath[] {
  return [...documents, ...userComponents]
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
    .slice(0, 2)
    .map((entity) => entity.path)
}

function normalizeSeedDocument(seed: LiteWikiDocumentSeed): LiteWikiDocument {
  const path = createDocumentPath(seed.title)
  return {
    ...seed,
    contentType: normalizeDocumentContentType(seed.contentType),
    id: path,
    kind: 'document',
    path,
    title: path,
  }
}

function normalizeSeedUserComponent(seed: LiteWikiUserComponentSeed): LiteWikiUserComponentEntity {
  return {
    ...seed,
    contentType: normalizeComponentContentType(seed.contentType),
    id: parseComponentReference(seed.path)?.relativePath ?? seed.path.slice(3),
    kind: 'component',
  }
}

function isLegacyRuntimeIndexDocument(document: LiteWikiDocument): boolean {
  return document.system === true && document.title === legacyRuntimeIndexDocumentTitle
}

function normalizeDocument(value: unknown): LiteWikiDocument | null {
  if (!value || typeof value !== 'object') return null

  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.title !== 'string' ||
    typeof candidate.source !== 'string' ||
    typeof candidate.createdAt !== 'string' ||
    typeof candidate.updatedAt !== 'string'
  ) {
    return null
  }

  const path = createDocumentPath(candidate.title)
  const parent =
    typeof candidate.parent === 'string'
      ? (parseDocumentReference(candidate.parent)?.path ?? null)
      : null

  return {
    contentType: normalizeDocumentContentType(candidate.contentType),
    createdAt: candidate.createdAt,
    id: path,
    kind: 'document',
    parent,
    path,
    source: candidate.source,
    ...(typeof candidate.system === 'boolean' ? { system: candidate.system } : {}),
    title: path,
    updatedAt: candidate.updatedAt,
  }
}

function normalizeUserComponent(value: unknown): LiteWikiUserComponentEntity | null {
  if (!value || typeof value !== 'object') return null

  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.path !== 'string' ||
    typeof candidate.title !== 'string' ||
    typeof candidate.source !== 'string' ||
    typeof candidate.createdAt !== 'string' ||
    typeof candidate.updatedAt !== 'string'
  ) {
    return null
  }

  const path = parseComponentReference(candidate.path)?.path
  if (!path) return null

  const parent =
    typeof candidate.parent === 'string'
      ? (parseComponentReference(candidate.parent)?.path ?? null)
      : null

  return {
    contentType: normalizeComponentContentType(candidate.contentType),
    createdAt: candidate.createdAt,
    id: parseComponentReference(path)?.relativePath ?? path.slice(3),
    kind: 'component',
    parent,
    path,
    source: candidate.source,
    ...(typeof candidate.system === 'boolean' ? { system: candidate.system } : {}),
    title: candidate.title,
    updatedAt: candidate.updatedAt,
  }
}
