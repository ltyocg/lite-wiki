import type { ApplicationResourceEntry } from '@lite-wiki/core'
import { buildDocumentCanonicalPathMap } from '@lite-wiki/document-organization/document-model.ts'
import {
  createDocumentSlug,
  createUniqueDocumentPath,
  getDocumentSlug,
} from '@lite-wiki/document-organization/document-paths.ts'
import type {
  EditorState,
  LiteWikiComponentPath,
  LiteWikiDocument,
  LiteWikiDocumentContentType,
  LiteWikiDocumentPath,
  LiteWikiEntity,
  LiteWikiEntityPath,
  LiteWikiLocalStylePath,
  LiteWikiUserComponentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '@lite-wiki/document-organization/types.ts'
import { suggestUntitledTitle } from '@lite-wiki/document-organization/wiki-storage.ts'
import { getComponentContentTypeExtension, normalizeTitle } from '@lite-wiki/wiki-domain/wiki-content.ts'
import type { TFunction } from 'i18next'
import { createDraftComponentPath, normalizeComponentEditorTitle } from './workspace-helpers.ts'

export {
  buildEditorState,
  createDraftComponentPath,
  createNewEditorState,
  createNextComponentFileName,
  createNextComponentFilePathInDirectory,
  createNextDocumentNameInParent,
  normalizeComponentEditorTitle,
  prependUniquePath,
} from './workspace-helpers.ts'

export function createPageSnapshotSignature(options: {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
  varFiles: Pick<ApplicationResourceEntry, 'path' | 'text' | 'type'>[]
}): string {
  return JSON.stringify({
    documents: options.documents.map((document) => ({
      contentType: document.contentType,
      id: document.id,
      parentId: document.parentId,
      slug: document.slug,
      canonicalPath: document.canonicalPath,
      source: document.source,
      system: document.system === true,
      title: document.title,
    })),
    userComponents: options.userComponents.map((component) => ({
      contentType: component.contentType,
      parent: component.parent ?? null,
      path: component.path,
      previewSource: component.previewSource,
      source: component.source,
      system: component.system === true,
      title: component.title,
    })),
    userStyles: options.userStyles.map((style) => ({
      contentType: style.contentType,
      parent: style.parent,
      path: style.path,
      source: style.source,
      system: style.system === true,
      title: style.title,
    })),
    varFiles: options.varFiles.map((file) => ({
      path: file.path,
      text: file.text,
      type: file.type,
    })),
  })
}

export function buildPreviewWorkspace(
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[],
  userStyles: LiteWikiUserStyleEntity[],
  editorState: EditorState,
  t: TFunction,
): {
  activeEntity: LiteWikiEntity
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
} {
  const activeEntity = buildEditorPreviewEntity(editorState, t)

  if (activeEntity.kind === 'document') {
    return {
      activeEntity,
      documents: upsertEntity(documents, activeEntity),
      userComponents,
      userStyles,
    }
  }

  if (activeEntity.kind === 'style') {
    return {
      activeEntity,
      documents,
      userComponents,
      userStyles: upsertEntity(userStyles, activeEntity),
    }
  }

  return {
    activeEntity,
    documents,
    userComponents: upsertEntity(userComponents, activeEntity),
    userStyles,
  }
}

export function buildEditorPreviewEntity(editorState: EditorState, t: TFunction): LiteWikiEntity {
  const title =
    editorState.kind === 'component'
      ? normalizeComponentEditorTitle(editorState.title) || t('untitledEntry')
      : normalizeTitle(editorState.title) || t('untitledEntry')
  const now = new Date().toISOString()

  if (editorState.kind === 'document') {
    let slug: string
    try {
      slug = createDocumentSlug(title)
    } catch {
      slug = getDocumentSlug(editorState.path as LiteWikiDocumentPath)
    }

    return {
      contentType: editorState.contentType as LiteWikiDocumentContentType,
      createdAt: now,
      id: editorState.id,
      kind: 'document',
      canonicalPath: editorState.path as LiteWikiDocumentPath,
      parentId: editorState.parent as string | null,
      slug,
      source: editorState.source,
      title,
      updatedAt: now,
    }
  }

  if (editorState.kind === 'style') {
    return {
      contentType: 'text/css',
      createdAt: now,
      id: editorState.id,
      kind: 'style',
      parent: null,
      path: editorState.path as LiteWikiLocalStylePath,
      source: editorState.source,
      title,
      updatedAt: now,
    }
  }

  return {
    contentType: editorState.contentType as LiteWikiUserComponentContentType,
    createdAt: now,
    id: editorState.id,
    kind: 'component',
    parent: editorState.parent as LiteWikiUserComponentEntity['parent'],
    path: editorState.path as LiteWikiUserComponentEntity['path'],
    previewSource: editorState.previewSource,
    source: editorState.source,
    title,
    updatedAt: now,
  }
}

export function getEditorDisplayTitle(
  editorState: Pick<EditorState, 'contentType' | 'kind' | 'title'>,
  t: TFunction,
): string {
  if (editorState.kind === 'component') {
    const componentTitle = normalizeComponentEditorTitle(editorState.title) || t('untitledEntry')
    return `${componentTitle}${getComponentContentTypeExtension(editorState.contentType as LiteWikiUserComponentContentType)}`
  }

  return normalizeTitle(editorState.title) || t('untitledEntry')
}

export function getDraftComponentPath(
  editorState: Pick<EditorState, 'contentType' | 'kind' | 'path' | 'title'>,
  t: TFunction,
): LiteWikiComponentPath {
  try {
    return createDraftComponentPath(editorState, t)
  } catch {
    return editorState.path as LiteWikiComponentPath
  }
}

export function isEditorDirty(editorState: EditorState, activeEntity: LiteWikiEntity | null): boolean {
  if (editorState.mode === 'new') return true
  if (!activeEntity) return false
  const activeParent = activeEntity.kind === 'document' ? activeEntity.parentId : activeEntity.parent
  return (
    editorState.parent !== activeParent ||
    editorState.title !== activeEntity.title ||
    editorState.source !== activeEntity.source ||
    (editorState.kind === 'component' &&
      activeEntity.kind === 'component' &&
      editorState.previewSource !== activeEntity.previewSource) ||
    editorState.contentType !== activeEntity.contentType
  )
}

export function createNextDocumentName(documents: LiteWikiDocument[], t: TFunction): LiteWikiDocumentPath {
  return createUniqueDocumentPath(
    documents.map((document) => document.canonicalPath),
    suggestUntitledTitle(t),
  )
}

export function replaceDocumentWithPathUpdate(
  documents: LiteWikiDocument[],
  nextDocument: LiteWikiDocument,
  originalId: string | null,
): LiteWikiDocument[] {
  const nextDocuments = originalId
    ? documents.map((document) => (document.id === originalId ? nextDocument : document))
    : [nextDocument, ...documents]
  const canonicalPathById = buildDocumentCanonicalPathMap(nextDocuments)

  return nextDocuments.map((document) => ({
    ...document,
    canonicalPath: canonicalPathById.get(document.id) as LiteWikiDocumentPath,
  }))
}

export function canLeaveCurrentEditor(isDirty: boolean, t: TFunction): boolean {
  return !isDirty || window.confirm(t('confirmDiscardDraft'))
}

export function findEntityByPath(
  path: LiteWikiEntityPath | null,
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[],
  userStyles: LiteWikiUserStyleEntity[],
): LiteWikiEntity | null {
  if (!path) return null
  return (
    documents.find((document) => document.canonicalPath === path) ??
    userComponents.find((component) => component.path === path) ??
    userStyles.find((style) => style.path === path) ??
    null
  )
}

export function upsertEntity<T extends LiteWikiEntity>(entities: T[], entity: T): T[] {
  const getEntityPath = (currentEntity: LiteWikiEntity) =>
    currentEntity.kind === 'document' ? currentEntity.canonicalPath : currentEntity.path
  const existingIndex = entities.findIndex((currentEntity) => getEntityPath(currentEntity) === getEntityPath(entity))
  if (existingIndex === -1) {
    return [entity, ...entities]
  }

  const nextEntities = [...entities]
  nextEntities[existingIndex] = entity
  return nextEntities
}
