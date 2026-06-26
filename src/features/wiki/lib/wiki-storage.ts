import type {LiteWikiComponent as RuntimeComponent} from '#lite-wiki/runtime'
import type {TFunction} from 'i18next'
import i18n from '../../../core/i18n.ts'
import type {InitialWorkspaceState, LiteWikiDocument, LiteWikiDocumentSeed, LiteWikiEntityPath, LiteWikiUserComponentEntity, LiteWikiUserComponentSeed, WorkspaceSeeds} from '../types.ts'
import {normalizeComponentContentType, normalizeDocumentContentType} from './wiki-content.ts'
import {createComponentPath, createDocumentPath, createShortDocumentId, parseComponentReference, parseDocumentReference} from './wiki-paths.ts'

const runtimeIndexDocumentId = 'RuntimeIdx'

type StoredWorkspace = {
  documents?: LiteWikiDocumentSeed[]
  userComponents?: LiteWikiUserComponentSeed[]
}

export function createInitialWorkspace(
  storageKey: string,
  seeds: WorkspaceSeeds,
  runtimeComponents: RuntimeComponent[],
): InitialWorkspaceState {
  const workspace = loadWorkspace(storageKey, seeds, runtimeComponents)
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

export function createDraftDocumentId(
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[],
): string {
  return createShortDocumentId([
    ...documents.map((document) => document.id),
    ...userComponents.map((component) => component.id),
  ])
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
      id: document.id,
      parent: document.parent,
      source: document.source,
      ...(document.system ? { system: true } : {}),
      title: document.title,
      updatedAt: document.updatedAt,
    })),
    userComponents: options.userComponents.map((component) => ({
      contentType: component.contentType,
      createdAt: component.createdAt,
      id: component.id,
      parent: component.parent,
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
  runtimeComponents: RuntimeComponent[],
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
        return mergeMissingSeedWorkspace(normalizedWorkspace, seeds, runtimeComponents)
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
    runtimeComponents,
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

function buildSeedWorkspace(
  seeds: WorkspaceSeeds,
  runtimeComponents: RuntimeComponent[],
): {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
} {
  const componentLines = runtimeComponents.map(
    (component) => `- \`${component.path}\` (${component.type})`,
  )

  return {
    documents: [
      ...seeds.documents.map((seed) => normalizeSeedDocument(seed)),
      {
        contentType: 'text/markdown',
        createdAt: '2026-05-19T00:00:00.000Z',
        id: runtimeIndexDocumentId,
        kind: 'document',
        parent: null,
        path: createDocumentPath(runtimeIndexDocumentId),
        source: [
          i18n.t('runtimeIndexHeading'),
          '',
          i18n.t('runtimeIndexSummary', { count: runtimeComponents.length }),
          '',
          i18n.t('runtimeIndexComponentList'),
          '',
          ...componentLines,
        ].join('\n'),
        system: true,
        title: i18n.t('runtimeIndexTitle'),
        updatedAt: '2026-05-19T00:00:00.000Z',
      },
    ],
    userComponents: (seeds.components ?? []).map((seed) => normalizeSeedUserComponent(seed)),
  }
}

function mergeMissingSeedWorkspace(
  workspace: {
    documents: LiteWikiDocument[]
    userComponents: LiteWikiUserComponentEntity[]
  },
  seeds: WorkspaceSeeds,
  runtimeComponents: RuntimeComponent[],
): {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
} {
  const seedWorkspace = buildSeedWorkspace(seeds, runtimeComponents)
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
  return {
    ...seed,
    contentType: normalizeDocumentContentType(seed.contentType),
    kind: 'document',
    path: createDocumentPath(seed.id),
  }
}

function normalizeSeedUserComponent(seed: LiteWikiUserComponentSeed): LiteWikiUserComponentEntity {
  return {
    ...seed,
    contentType: normalizeComponentContentType(seed.contentType),
    kind: 'component',
    path: createComponentPath(seed.id),
  }
}

function normalizeDocument(value: unknown): LiteWikiDocument | null {
  if (!value || typeof value !== 'object') return null

  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.id !== 'string' ||
    typeof candidate.title !== 'string' ||
    typeof candidate.source !== 'string' ||
    typeof candidate.createdAt !== 'string' ||
    typeof candidate.updatedAt !== 'string'
  ) {
    return null
  }

  const path = createDocumentPath(candidate.id)
  const parent =
    typeof candidate.parent === 'string'
      ? (parseDocumentReference(candidate.parent)?.path ?? null)
      : null

  return {
    contentType: normalizeDocumentContentType(candidate.contentType),
    createdAt: candidate.createdAt,
    id: candidate.id,
    kind: 'document',
    parent,
    path,
    source: candidate.source,
    ...(typeof candidate.system === 'boolean' ? { system: candidate.system } : {}),
    title: candidate.title,
    updatedAt: candidate.updatedAt,
  }
}

function normalizeUserComponent(value: unknown): LiteWikiUserComponentEntity | null {
  if (!value || typeof value !== 'object') return null

  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.id !== 'string' ||
    typeof candidate.title !== 'string' ||
    typeof candidate.source !== 'string' ||
    typeof candidate.createdAt !== 'string' ||
    typeof candidate.updatedAt !== 'string'
  ) {
    return null
  }

  const path = createComponentPath(candidate.id)
  const parent =
    typeof candidate.parent === 'string'
      ? (parseComponentReference(candidate.parent)?.path ?? null)
      : null

  return {
    contentType: normalizeComponentContentType(candidate.contentType),
    createdAt: candidate.createdAt,
    id: candidate.id,
    kind: 'component',
    parent,
    path,
    source: candidate.source,
    ...(typeof candidate.system === 'boolean' ? { system: candidate.system } : {}),
    title: candidate.title,
    updatedAt: candidate.updatedAt,
  }
}
