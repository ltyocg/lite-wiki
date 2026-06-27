import type {TFunction} from 'i18next'
import type {InitialWorkspaceState, LiteWikiDocument, LiteWikiDocumentSeed, LiteWikiEntityPath, LiteWikiUserComponentEntity, LiteWikiUserComponentSeed, WorkspaceSeeds} from '../types.ts'
import {normalizeComponentContentType, normalizeDocumentContentType} from './wiki-content.ts'
import {createDocumentPath, parseComponentReference} from './wiki-paths.ts'

const legacyRuntimeIndexDocumentTitle = '运行时索引'

export function createInitialWorkspace(seeds: WorkspaceSeeds): InitialWorkspaceState {
  const workspace = buildSeedWorkspace(seeds)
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

function buildSeedWorkspace(seeds: WorkspaceSeeds): {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
} {
  return {
    documents: seeds.documents
      .map((seed) => normalizeSeedDocument(seed))
      .filter((document) => !isLegacyRuntimeIndexDocument(document)),
    userComponents: (seeds.components ?? []).map((seed) => normalizeSeedUserComponent(seed)),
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
