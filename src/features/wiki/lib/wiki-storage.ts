import type {LiteWikiComponent} from '#lite-wiki/runtime'
import type {TFunction} from 'i18next'
import i18n from '../../../core/i18n.ts'
import type {InitialWorkspaceState, LiteWikiDocument, LiteWikiDocumentSeed, WorkspaceViewMode} from '../types.ts'
import {normalizeContentType} from './wiki-content.ts'

export function loadWorkspaceViewMode(storageKey: string): WorkspaceViewMode {
  const stored = window.localStorage.getItem(getWorkspaceViewStorageKey(storageKey))
  return stored === 'stacked' || stored === 'tabs' ? stored : 'tabs'
}

export function getWorkspaceViewStorageKey(storageKey: string): string {
  return `${storageKey}:workspace-view`
}

export function createInitialWorkspace(
  storageKey: string,
  legacyStorageKeys: string[],
  seeds: LiteWikiDocumentSeed[],
  components: LiteWikiComponent[],
): InitialWorkspaceState {
  const documents = loadDocuments(storageKey, legacyStorageKeys, seeds, components)
  const storyTitles = getInitialStoryTitles(documents)

  return {
    activeStoryKey: storyTitles[0] ?? documents[0]?.title ?? null,
    documents,
    storyTitles,
  }
}

export function suggestUntitledTitle(documents: LiteWikiDocument[], t: TFunction): string {
  return ensureUniqueTitle(t('newEntryTitleBase'), documents)
}

export function ensureUniqueTitle(title: string, documents: LiteWikiDocument[], originalTitle?: string | null): string {
  if (title === originalTitle) return title

  const knownTitles = new Set(documents.map((document) => document.title))
  if (!knownTitles.has(title)) return title

  let index = 2
  let nextTitle = `${title} ${index}`
  while (knownTitles.has(nextTitle) && nextTitle !== originalTitle) {
    index += 1
    nextTitle = `${title} ${index}`
  }
  return nextTitle
}

export function areSameTitles(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false
  return left.every((title, index) => title === right[index])
}

function loadDocuments(
  storageKey: string,
  legacyStorageKeys: string[],
  seeds: LiteWikiDocumentSeed[],
  components: LiteWikiComponent[],
): LiteWikiDocument[] {
  const storageKeys = [storageKey, ...legacyStorageKeys]

  for (const candidateKey of storageKeys) {
    const storedValue = window.localStorage.getItem(candidateKey)
    if (!storedValue) continue

    try {
      const parsedValue = JSON.parse(storedValue) as unknown
      if (Array.isArray(parsedValue)) {
        const documents = parsedValue.map(normalizeDocument).filter((document): document is LiteWikiDocument => document !== null)
        if (parsedValue.length === 0 || documents.length > 0) return documents
      }
    } catch (error) {
      console.warn(i18n.t('readLocalDraftsFailed', {key: candidateKey}), error)
    }
  }

  return buildSeedDocuments(seeds, components)
}

function buildSeedDocuments(seeds: LiteWikiDocumentSeed[], components: LiteWikiComponent[]): LiteWikiDocument[] {
  const componentLines = components.map((component) => `- \`${component.path}\` (${component.type})`)
  return [
    ...seeds.map((seed) => ({
      ...seed,
      contentType: normalizeContentType(seed.contentType),
    })),
    {
      contentType: 'text/markdown',
      title: i18n.t('runtimeIndexTitle'),
      createdAt: '2026-05-19T00:00:00.000Z',
      updatedAt: '2026-05-19T00:00:00.000Z',
      system: true,
      text: [
        i18n.t('runtimeIndexHeading'),
        '',
        i18n.t('runtimeIndexSummary', {count: components.length}),
        '',
        i18n.t('runtimeIndexComponentList'),
        '',
        ...componentLines,
      ].join('\n'),
    },
  ]
}

function getInitialStoryTitles(documents: LiteWikiDocument[]): string[] {
  return documents.slice(0, 2).map((document) => document.title)
}

function normalizeDocument(value: unknown): LiteWikiDocument | null {
  if (!value || typeof value !== 'object') return null

  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.title !== 'string'
    || typeof candidate.text !== 'string'
    || typeof candidate.createdAt !== 'string'
    || typeof candidate.updatedAt !== 'string'
  ) {
    return null
  }

  return {
    contentType: normalizeContentType(candidate.contentType),
    createdAt: candidate.createdAt,
    ...(typeof candidate.system === 'boolean' ? {system: candidate.system} : {}),
    text: candidate.text,
    title: candidate.title,
    updatedAt: candidate.updatedAt,
  }
}
