import type {
  LiteWikiDocument,
  LiteWikiDocumentContentType,
  LiteWikiEntity,
  LiteWikiUserComponentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
  WikiDomainServices
} from '@lite-wiki/wiki-domain/helpers'
import { getDocumentSlug } from '@lite-wiki/wiki-domain/helpers'
import type { TFunction } from 'i18next'
import { isEditorDirty } from './layout-helpers.ts'
import {
  appendUniquePath,
  buildEditorState,
  createDraftComponentPath,
  createNewEditorState,
  createNextComponentFileName,
  createNextComponentFilePathInDirectory,
  createNextDocumentNameInParent,
  formatDomainError,
  updateOpenTabs
} from './workspace-helpers.ts'
import type { WorkspaceAction } from './workspace-reducer.ts'
import { getActiveDraft, getActiveEntity, getEntityMap, getEntityPath } from './workspace-selectors.ts'
import type { WorkspaceState } from './workspace-state.ts'

export type WorkspaceCommandResult =
  | { action: WorkspaceAction; error?: undefined }
  | { action?: undefined; error: string }
  | null

export type CommitEditorOptions = {
  keepEditing?: boolean
}

export type WorkspaceUiActions = {
  cancelEditing(state: WorkspaceState): WorkspaceCommandResult
  commitEditorDraft(
    state: WorkspaceState,
    t: TFunction,
    now?: string,
    options?: CommitEditorOptions
  ): WorkspaceCommandResult
  createComponentDraft(state: WorkspaceState, directory: string | undefined, t: TFunction): WorkspaceCommandResult
  createDocumentDraft(
    state: WorkspaceState,
    options: { parentId?: string | null; path?: string; title?: string } | undefined,
    t: TFunction
  ): WorkspaceCommandResult
  deleteActiveEntity(state: WorkspaceState, t: TFunction): WorkspaceCommandResult
  openEntityCommand(state: WorkspaceState, path: string, t: TFunction): WorkspaceCommandResult
}

export type WorkspaceDomainServices = WikiDomainServices

export function createWorkspaceUiActions(options: { wikiDomain: WikiDomainServices }): WorkspaceUiActions {
  const domain: WorkspaceDomainServices = options.wikiDomain
  return {
    cancelEditing,
    commitEditorDraft: (state, t, now, commitOptions) => commitEditorDraft(state, t, domain, now, commitOptions),
    createComponentDraft: (state, directory, t) => createComponentDraft(state, directory, t, domain),
    createDocumentDraft: (state, options, t) => createDocumentDraft(state, options, t, domain),
    deleteActiveEntity: (state, t) => deleteActiveEntity(state, t, domain),
    openEntityCommand: (state, path, t) => openEntityCommand(state, path, t, domain)
  }
}

export function createDocumentDraft(
  state: WorkspaceState,
  options: { parentId?: string | null; path?: string; title?: string } | undefined,
  t: TFunction,
  domain: WorkspaceDomainServices
): WorkspaceCommandResult {
  const parentId = options?.parentId ?? null
  const parentDocument = parentId ? (state.domain.documents.find((document) => document.id === parentId) ?? null) : null
  const path =
    options?.path ?? createNextDocumentNameInParent(state.domain.documents, t, parentDocument?.canonicalPath ?? null)
  const editorState = createNewEditorState({
    id: domain.createWikiEntityId(),
    kind: 'document',
    parent: parentId,
    path,
    title: options?.title ?? getDocumentSlug(path),
    t
  })

  return {
    action: {
      activeEntityPath: editorState.path,
      editorState,
      sidebarTreeMode: 'documents',
      type: 'session/start-new'
    }
  }
}

export function createComponentDraft(
  state: WorkspaceState,
  directory: string | undefined,
  t: TFunction,
  domain: WorkspaceDomainServices
): WorkspaceCommandResult {
  const editorState = createNewEditorState({
    id: domain.createWikiEntityId(),
    kind: 'component',
    path: directory
      ? createNextComponentFilePathInDirectory(state.domain.userComponents, directory)
      : createNextComponentFileName(state.domain.userComponents),
    t
  })

  return {
    action: {
      activeEntityPath: editorState.path,
      editorState,
      sidebarTreeMode: 'components',
      type: 'session/start-new'
    }
  }
}

export function openEntityCommand(
  state: WorkspaceState,
  path: string,
  t: TFunction,
  domain: WorkspaceDomainServices
): WorkspaceCommandResult {
  const resolvedPath = domain.resolveDocumentReferencePath(path, state.domain.documents) ?? path
  const existingEntity = getEntityMap(state).get(resolvedPath)
  if (existingEntity) {
    if (
      resolvedPath === state.session.activeEntityPath &&
      !state.session.navigatorState.isEditing &&
      !isEditorDirty(getActiveDraft(state), existingEntity)
    )
      return null

    return {
      action: {
        activeEntityPath: resolvedPath,
        editorState: buildEditorState(existingEntity),
        sidebarTreeMode: existingEntity.kind === 'document' ? 'documents' : 'components',
        type: 'session/open-existing'
      }
    }
  }

  const missingDocumentReference = domain.parseDocumentReference(resolvedPath)
  if (!missingDocumentReference) return null

  const referenceSegments = missingDocumentReference.path.split('/')
  const parentPath = referenceSegments.slice(0, -1).join('/')
  const parentDocument = state.domain.documents.find((document) => document.canonicalPath === parentPath)
  return createDocumentDraft(
    state,
    {
      parentId: parentDocument?.id ?? null,
      path: missingDocumentReference.path,
      title: getDocumentSlug(missingDocumentReference.path)
    },
    t,
    domain
  )
}

export function commitEditorDraft(
  state: WorkspaceState,
  t: TFunction,
  domain: WorkspaceDomainServices,
  now = new Date().toISOString(),
  options: CommitEditorOptions = {}
): WorkspaceCommandResult {
  const editorState = getActiveDraft(state)
  const activeEntity = getActiveEntity(state)
  const previousEntity = activeEntity?.kind === editorState.kind ? activeEntity : null
  const metadata = {
    createdAt: previousEntity?.createdAt ?? now,
    id: previousEntity?.id ?? editorState.id,
    ...(activeEntity?.system ? { system: true } : {}),
    updatedAt: now
  }
  const normalizedTitle = domain.normalizeTitle(editorState.title)

  if (editorState.kind === 'document') {
    if (!normalizedTitle) return { error: t('emptyDocumentTitle') }

    let nextPath: string
    let slug: string
    const parentId = editorState.parent as string | null
    const parentDocument = parentId
      ? (state.domain.documents.find((document) => document.id === parentId) ?? null)
      : null
    try {
      slug = domain.createDocumentSlug(normalizedTitle)
      nextPath = domain.createDocumentPath(parentDocument ? `${parentDocument.canonicalPath}/${slug}` : slug)
    } catch (error) {
      return { error: formatDomainError(error, t) }
    }

    const originalDocumentId = activeEntity?.kind === 'document' ? activeEntity.id : null
    if (
      state.domain.documents.some(
        (document) => document.canonicalPath === nextPath && document.id !== (originalDocumentId ?? editorState.id)
      )
    ) {
      return { error: t('duplicateDocumentName') }
    }

    const nextDocument: LiteWikiDocument = {
      ...metadata,
      contentType: editorState.contentType as LiteWikiDocumentContentType,
      kind: 'document',
      canonicalPath: nextPath,
      parentId,
      slug,
      source: editorState.source,
      title: normalizedTitle
    }

    try {
      const documentMutation = domain.commitDocumentWorkspaceMutation({
        nextDocuments: originalDocumentId
          ? state.domain.documents.map((document) => (document.id === originalDocumentId ? nextDocument : document))
          : [nextDocument, ...state.domain.documents],
        previousDocuments: state.domain.documents,
        updatedAt: now,
        userComponents: state.domain.userComponents
      })
      const persistedDocument =
        documentMutation.documents.find((document) => document.id === nextDocument.id) ?? nextDocument
      const nextActivePath = persistedDocument.canonicalPath
      const pathChanges = new Map(documentMutation.pathChanges)
      pathChanges.set(editorState.path, nextActivePath)
      return createEntityCommitResult(state, persistedDocument, {
        domain: {
          documents: documentMutation.documents,
          userComponents: documentMutation.userComponents
        },
        openTabs: updateOpenTabs(state.session.openTabs, pathChanges, nextActivePath),
        keepEditing: options.keepEditing
      })
    } catch (error) {
      return { error: formatDomainError(error, t) }
    }
  }

  if (editorState.kind === 'style') {
    const nextStyle: LiteWikiUserStyleEntity = {
      ...metadata,
      contentType: 'text/css',
      kind: 'style',
      path: editorState.path,
      source: editorState.source,
      title: editorState.path
    }

    return createEntityCommitResult(state, nextStyle, {
      domain: {
        userStyles:
          editorState.mode === 'new'
            ? [nextStyle, ...state.domain.userStyles]
            : state.domain.userStyles.map((style) => (style.path === nextStyle.path ? nextStyle : style))
      },
      keepEditing: options.keepEditing
    })
  }

  let nextComponentPath: string
  try {
    nextComponentPath = createDraftComponentPath(editorState, t)
  } catch (error) {
    return { error: formatDomainError(error, t) }
  }

  const originalPath = editorState.originalPath as string | null
  if (
    state.domain.userComponents.some(
      (component) => component.path === nextComponentPath && component.path !== (originalPath ?? nextComponentPath)
    )
  ) {
    return { error: t('duplicateComponentFileName') }
  }

  const nextComponent: LiteWikiUserComponentEntity = {
    ...metadata,
    contentType: editorState.contentType as LiteWikiUserComponentContentType,
    kind: 'component',
    path: nextComponentPath,
    previewSource: editorState.previewSource,
    source: editorState.source,
    title: nextComponentPath
  }
  const previousComponentPath = originalPath ?? (editorState.path as LiteWikiUserComponentEntity['path'])
  const nextOpenTabs = updateOpenTabs(
    state.session.openTabs,
    new Map([[previousComponentPath, nextComponent.path]]),
    nextComponent.path
  )

  if (!originalPath) {
    return createEntityCommitResult(state, nextComponent, {
      domain: { userComponents: [nextComponent, ...state.domain.userComponents] },
      openTabs: nextOpenTabs,
      keepEditing: options.keepEditing
    })
  }

  try {
    const nextUserComponents = state.domain.userComponents.map((component) =>
      component.path === originalPath ? nextComponent : component
    )
    const renamedWorkspace = domain.renameComponentReferencesInWorkspace({
      documents: state.domain.documents,
      newPath: nextComponent.path,
      oldPath: originalPath,
      userComponents: nextUserComponents
    })

    return createEntityCommitResult(state, nextComponent, {
      domain: renamedWorkspace,
      openTabs: nextOpenTabs,
      keepEditing: options.keepEditing
    })
  } catch (error) {
    return { error: formatDomainError(error, t) }
  }
}

/** 提交动作只声明变化的集合，其余集合和标签数组继续复用。 */
function createEntityCommitResult(
  state: WorkspaceState,
  entity: LiteWikiEntity,
  options: {
    domain?: Partial<WorkspaceState['domain']>
    openTabs?: string[]
    keepEditing?: boolean
  }
): WorkspaceCommandResult {
  const activeEntityPath = getEntityPath(entity)
  return {
    action: {
      type: 'entity/commit',
      ...state.domain,
      ...options.domain,
      activeEntityPath,
      editorState: buildEditorState(entity),
      isEditing: options.keepEditing === true,
      openTabs: options.openTabs ?? appendUniquePath(state.session.openTabs, activeEntityPath)
    }
  }
}

export function cancelEditing(state: WorkspaceState): WorkspaceCommandResult {
  const editorState = getActiveDraft(state)
  if (editorState.mode === 'new') {
    const openTabs = state.session.openTabs.filter((path) => path !== editorState.path)
    const activeEntityPath =
      openTabs[0] ??
      state.domain.documents[0]?.canonicalPath ??
      state.domain.userComponents[0]?.path ??
      state.domain.userStyles[0]?.path ??
      null
    const activeEntity = activeEntityPath ? getEntityMap(state).get(activeEntityPath) : null

    return {
      action: {
        activeEntityPath,
        editorState: activeEntity ? buildEditorState(activeEntity) : editorState,
        isEditing: activeEntityPath === null,
        openTabs,
        type: 'session/cancel'
      }
    }
  }

  const activeEntity = getActiveEntity(state)
  if (!activeEntity) return null
  return {
    action: {
      activeEntityPath: state.session.activeEntityPath,
      editorState: buildEditorState(activeEntity),
      isEditing: false,
      openTabs: state.session.openTabs,
      type: 'session/cancel'
    }
  }
}

export function deleteActiveEntity(
  state: WorkspaceState,
  t: TFunction,
  domain: WorkspaceDomainServices
): WorkspaceCommandResult {
  const editorState = getActiveDraft(state)
  if (editorState.mode === 'new') return cancelEditing(state)

  const targetEntity = getActiveEntity(state)
  if (!targetEntity) return null

  let documents = state.domain.documents
  try {
    if (targetEntity.kind === 'document') {
      documents = domain.deleteDocumentFromWorkspace(state.domain.documents, targetEntity.id)
    }
  } catch (error) {
    return { error: formatDomainError(error, t) }
  }

  const userComponents =
    targetEntity.kind === 'component'
      ? state.domain.userComponents.filter((component) => component.path !== targetEntity.path)
      : state.domain.userComponents
  const userStyles =
    targetEntity.kind === 'style'
      ? state.domain.userStyles.filter((style) => style.path !== targetEntity.path)
      : state.domain.userStyles
  const targetPath = targetEntity.kind === 'document' ? targetEntity.canonicalPath : targetEntity.path
  const openTabs = state.session.openTabs.filter((path) => path !== targetPath)
  const activeEntityPath =
    openTabs[0] ?? documents[0]?.canonicalPath ?? userComponents[0]?.path ?? userStyles[0]?.path ?? null
  const nextEntity = activeEntityPath
    ? (documents.find((document) => document.canonicalPath === activeEntityPath) ??
      userComponents.find((component) => component.path === activeEntityPath) ??
      userStyles.find((style) => style.path === activeEntityPath) ??
      null)
    : null

  return {
    action: {
      activeEntityPath,
      documents,
      editorState: nextEntity ? buildEditorState(nextEntity) : editorState,
      isEditing: activeEntityPath === null,
      openTabs,
      type: 'entity/delete',
      userComponents,
      userStyles
    }
  }
}
