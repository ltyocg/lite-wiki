import type { Resource } from '@lite-wiki/core'
import type {
  LiteWikiDocumentContentType,
  LiteWikiUserComponentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
  WikiDomainServices
} from '@lite-wiki/wiki-domain/helpers'
import {
  buildDocumentCanonicalPathMap,
  createDocumentSlug,
  createUniqueDocumentPath,
  getComponentContentTypeExtension,
  getDocumentSlug,
  type LiteWikiDocument,
  type LiteWikiEntity,
  normalizeTitle,
  suggestUntitledTitle
} from '@lite-wiki/wiki-domain/helpers'
import type { TFunction } from 'i18next'
import {
  buildEditorState,
  createDraftComponentPath,
  createNewEditorState,
  normalizeComponentEditorTitle
} from './workspace-helpers.ts'
import { createWorkspaceState, type EditorState, type WorkspaceState } from './workspace-state.ts'

export {
  buildEditorState,
  createDraftComponentPath,
  createNewEditorState,
  createNextComponentFileName,
  createNextComponentFilePathInDirectory,
  createNextDocumentNameInParent,
  normalizeComponentEditorTitle
} from './workspace-helpers.ts'

export function createPageSnapshotSignature(options: {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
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
      title: document.title
    })),
    userComponents: options.userComponents.map((component) => ({
      contentType: component.contentType,
      id: component.id,
      path: component.path,
      previewSource: component.previewSource,
      source: component.source,
      system: component.system === true,
      title: component.title
    })),
    userStyles: options.userStyles.map((style) => ({
      contentType: style.contentType,
      id: style.id,
      path: style.path,
      source: style.source,
      system: style.system === true,
      title: style.title
    }))
  })
}

export type PreviewWorkspaceData = {
  activeEntity: LiteWikiEntity
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
}

/** 文档编辑时可选的父文档列表：排除自己和自己的后代，按路径排序。 */
export function buildDocumentParentOptions(
  documents: LiteWikiDocument[],
  editorState: Pick<EditorState, 'id' | 'kind'>,
  domain: WikiDomainServices,
  t: TFunction
): { id: string | null; label: string }[] {
  if (editorState.kind !== 'document') return []

  const descendantIds = domain.getDocumentDescendantIds(documents, editorState.id)
  return [
    { id: null, label: t('documentRootLabel') },
    ...documents
      .filter((document) => document.id !== editorState.id && !descendantIds.has(document.id))
      .toSorted((left, right) => left.canonicalPath.localeCompare(right.canonicalPath))
      .map((document) => ({ id: document.id, label: document.canonicalPath }))
  ]
}

/** Shell 重挂载时优先恢复已保存的会话状态，否则从资源构建初始工作区。 */
export function createInitialWorkspaceState(options: {
  domain: WikiDomainServices
  resources: readonly Resource[]
  saved: WorkspaceState | undefined
  t: TFunction
}): WorkspaceState {
  if (options.saved) return options.saved

  const initialWorkspace = options.domain.createInitialWorkspace(options.resources)
  const initialEntity =
    findEntityByPath(
      initialWorkspace.activeEntityPath,
      initialWorkspace.documents,
      initialWorkspace.userComponents,
      initialWorkspace.userStyles
    ) ??
    initialWorkspace.documents[0] ??
    initialWorkspace.userComponents[0] ??
    initialWorkspace.userStyles[0] ??
    null
  const initialEditorState = initialEntity
    ? buildEditorState(initialEntity)
    : createNewEditorState({
      id: options.domain.createWikiEntityId(),
      kind: 'document',
      t: options.t
    })

  return createWorkspaceState({
    activeEntityPath: initialWorkspace.activeEntityPath,
    documents: initialWorkspace.documents,
    editorState: initialEditorState,
    isEditing: initialEntity === null,
    openTabs: initialWorkspace.openEntityPaths,
    savedPageSignature: createPageSnapshotSignature({
      documents: initialWorkspace.documents,
      userComponents: initialWorkspace.userComponents,
      userStyles: initialWorkspace.userStyles
    }),
    sidebarTreeMode:
      initialWorkspace.userComponents.some((component) => component.path === initialWorkspace.activeEntityPath) ||
      initialWorkspace.userStyles.some((style) => style.path === initialWorkspace.activeEntityPath)
        ? 'components'
        : 'documents',
    userComponents: initialWorkspace.userComponents,
    userStyles: initialWorkspace.userStyles
  })
}

export function buildPreviewWorkspace(
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[],
  userStyles: LiteWikiUserStyleEntity[],
  editorState: EditorState,
  t: TFunction
): PreviewWorkspaceData {
  const original = findEntityByPath(editorState.path, documents, userComponents, userStyles)
  if (original && editorState.mode === 'edit' && !isEditorDirty(editorState, original)) {
    return { activeEntity: original, documents, userComponents, userStyles }
  }
  const activeEntity = buildEditorPreviewEntity(editorState, t)
  const preview = { activeEntity, documents, userComponents, userStyles }

  if (activeEntity.kind === 'document') {
    preview.documents = upsertEntity(documents, activeEntity)
  } else if (activeEntity.kind === 'style') {
    preview.userStyles = upsertEntity(userStyles, activeEntity)
  } else {
    preview.userComponents = upsertEntity(userComponents, activeEntity)
  }
  return preview
}

export function buildEditorPreviewEntity(editorState: EditorState, t: TFunction): LiteWikiEntity {
  const title =
    editorState.kind === 'component'
      ? normalizeComponentEditorTitle(editorState.title) || t('untitledEntry')
      : normalizeTitle(editorState.title) || t('untitledEntry')
  const now = new Date().toISOString()
  const metadata = { createdAt: now, id: editorState.id, source: editorState.source, updatedAt: now }

  if (editorState.kind === 'document') {
    let slug: string
    try {
      slug = createDocumentSlug(title)
    } catch {
      slug = getDocumentSlug(editorState.path as string)
    }

    return {
      ...metadata,
      contentType: editorState.contentType as LiteWikiDocumentContentType,
      kind: 'document',
      canonicalPath: editorState.path as string,
      parentId: editorState.parent as string | null,
      slug,
      title
    }
  }

  if (editorState.kind === 'style') {
    return {
      ...metadata,
      contentType: 'text/css',
      kind: 'style',
      path: editorState.path,
      title: editorState.path
    }
  }

  return {
    ...metadata,
    contentType: editorState.contentType as LiteWikiUserComponentContentType,
    kind: 'component',
    path: editorState.path as LiteWikiUserComponentEntity['path'],
    previewSource: editorState.previewSource,
    title: editorState.path as LiteWikiUserComponentEntity['path']
  }
}

export function getEditorDisplayTitle(
  editorState: Pick<EditorState, 'contentType' | 'kind' | 'title'>,
  t: TFunction
): string {
  if (editorState.kind === 'component') {
    const componentTitle = normalizeComponentEditorTitle(editorState.title) || t('untitledEntry')
    return `${componentTitle}${getComponentContentTypeExtension(editorState.contentType as LiteWikiUserComponentContentType)}`
  }

  return normalizeTitle(editorState.title) || t('untitledEntry')
}

export function getDraftComponentPath(
  editorState: Pick<EditorState, 'contentType' | 'kind' | 'path' | 'title'>,
  t: TFunction
): string {
  try {
    return createDraftComponentPath(editorState, t)
  } catch {
    return editorState.path
  }
}

export function isEditorDirty(editorState: EditorState, activeEntity: LiteWikiEntity | null): boolean {
  if (editorState.mode === 'new') return true
  if (!activeEntity) return false
  const activeParent = activeEntity.kind === 'document' ? activeEntity.parentId : null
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

export function createNextDocumentName(documents: LiteWikiDocument[], t: TFunction): string {
  return createUniqueDocumentPath(
    documents.map((document) => document.canonicalPath),
    suggestUntitledTitle(t)
  )
}

export function replaceDocumentWithPathUpdate(
  documents: LiteWikiDocument[],
  nextDocument: LiteWikiDocument,
  originalId: string | null
): LiteWikiDocument[] {
  const nextDocuments = originalId
    ? documents.map((document) => (document.id === originalId ? nextDocument : document))
    : [nextDocument, ...documents]
  const canonicalPathById = buildDocumentCanonicalPathMap(nextDocuments)

  return nextDocuments.map((document) => ({
    ...document,
    canonicalPath: canonicalPathById.get(document.id) as string
  }))
}

export function canLeaveCurrentEditor(isDirty: boolean, t: TFunction): boolean {
  return !isDirty || window.confirm(t('confirmDiscardDraft'))
}

export function findEntityByPath(
  path: string | null,
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[],
  userStyles: LiteWikiUserStyleEntity[]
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

  return entities[existingIndex] === entity ? entities : entities.with(existingIndex, entity)
}
