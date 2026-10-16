import { getDocumentSlug } from '@lite-wiki/document-organization/document-paths.ts'
import type { DocumentOrganizationServices } from '@lite-wiki/document-organization/services.ts'
import type {
  LiteWikiComponentPath,
  LiteWikiDocument,
  LiteWikiDocumentContentType,
  LiteWikiDocumentPath,
  LiteWikiEntityPath,
  LiteWikiLocalStylePath,
  LiteWikiUserComponentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
} from '@lite-wiki/document-organization/types.ts'
import type { WikiDomainServices } from '@lite-wiki/wiki-domain/services.ts'
import type { TFunction } from 'i18next'
import {
  buildEditorState,
  createDraftComponentPath,
  createNewEditorState,
  createNextComponentFileName,
  createNextComponentFilePathInDirectory,
  createNextDocumentNameInParent,
  normalizeComponentEditorTitle,
  prependUniquePath,
} from './workspace-helpers.ts'
import type { WorkspaceAction } from './workspace-reducer.ts'
import { getActiveDraft, getActiveEntity, getEntityMap } from './workspace-selectors.ts'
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
    options?: CommitEditorOptions,
  ): WorkspaceCommandResult
  createComponentDraft(state: WorkspaceState, directory: string | undefined, t: TFunction): WorkspaceCommandResult
  createDocumentDraft(
    state: WorkspaceState,
    options: { parentId?: string | null; path?: LiteWikiDocumentPath; title?: string } | undefined,
    t: TFunction,
  ): WorkspaceCommandResult
  deleteActiveEntity(state: WorkspaceState): WorkspaceCommandResult
  openEntityCommand(state: WorkspaceState, path: LiteWikiEntityPath, t: TFunction): WorkspaceCommandResult
}

export type WorkspaceDomainServices = WikiDomainServices & DocumentOrganizationServices

export function createWorkspaceUiActions(options: {
  documentOrganization: DocumentOrganizationServices
  wikiDomain: WikiDomainServices
}): WorkspaceUiActions {
  const domain: WorkspaceDomainServices = { ...options.wikiDomain, ...options.documentOrganization }
  return {
    cancelEditing,
    commitEditorDraft: (state, t, now, commitOptions) => commitEditorDraft(state, t, domain, now, commitOptions),
    createComponentDraft,
    createDocumentDraft: (state, options, t) => createDocumentDraft(state, options, t, domain),
    deleteActiveEntity: (state) => deleteActiveEntity(state, domain),
    openEntityCommand: (state, path, t) => openEntityCommand(state, path, t, domain),
  }
}

export function createDocumentDraft(
  state: WorkspaceState,
  options: { parentId?: string | null; path?: LiteWikiDocumentPath; title?: string } | undefined,
  t: TFunction,
  domain: WorkspaceDomainServices,
): WorkspaceCommandResult {
  const parentId = options?.parentId ?? null
  const parentDocument = parentId ? (state.domain.documents.find((document) => document.id === parentId) ?? null) : null
  const path =
    options?.path ?? createNextDocumentNameInParent(state.domain.documents, t, parentDocument?.canonicalPath ?? null)
  const editorState = createNewEditorState({
    id: domain.createDocumentId(),
    kind: 'document',
    parent: parentId,
    path,
    title: options?.title ?? getDocumentSlug(path),
    t,
  })

  return {
    action: {
      activeEntityPath: editorState.path,
      editorState,
      sidebarTreeMode: 'documents',
      type: 'session/start-new',
    },
  }
}

export function createComponentDraft(
  state: WorkspaceState,
  directory: string | undefined,
  t: TFunction,
): WorkspaceCommandResult {
  const editorState = createNewEditorState({
    id: directory
      ? createNextComponentFilePathInDirectory(state.domain.userComponents, directory)
      : createNextComponentFileName(state.domain.userComponents),
    kind: 'component',
    t,
  })

  return {
    action: {
      activeEntityPath: editorState.path,
      editorState,
      sidebarTreeMode: 'components',
      type: 'session/start-new',
    },
  }
}

export function openEntityCommand(
  state: WorkspaceState,
  path: LiteWikiEntityPath,
  t: TFunction,
  domain: WorkspaceDomainServices,
): WorkspaceCommandResult {
  const resolvedPath = domain.resolveDocumentReferencePath(path, state.domain.documents) ?? path
  const existingEntity = getEntityMap(state).get(resolvedPath)
  if (existingEntity) {
    return {
      action: {
        activeEntityPath: resolvedPath,
        sidebarTreeMode: existingEntity.kind === 'document' ? 'documents' : 'components',
        type: 'session/open-existing',
      },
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
      title: getDocumentSlug(missingDocumentReference.path),
    },
    t,
    domain,
  )
}

export function commitEditorDraft(
  state: WorkspaceState,
  t: TFunction,
  domain: WorkspaceDomainServices,
  now = new Date().toISOString(),
  options: CommitEditorOptions = {},
): WorkspaceCommandResult {
  const editorState = getActiveDraft(state)
  const activeEntity = getActiveEntity(state)
  const normalizedTitle = domain.normalizeTitle(editorState.title)

  if (editorState.kind === 'document') {
    if (!normalizedTitle) return { error: t('emptyDocumentTitle') }

    let nextPath: LiteWikiDocumentPath
    let slug: string
    const parentId = editorState.parent as string | null
    const parentDocument = parentId
      ? (state.domain.documents.find((document) => document.id === parentId) ?? null)
      : null
    try {
      slug = domain.createDocumentSlug(normalizedTitle)
      nextPath = domain.createDocumentPath(parentDocument ? `${parentDocument.canonicalPath}/${slug}` : slug)
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }

    const originalDocumentId = activeEntity?.kind === 'document' ? activeEntity.id : null
    if (
      state.domain.documents.some(
        (document) => document.canonicalPath === nextPath && document.id !== (originalDocumentId ?? editorState.id),
      )
    ) {
      return { error: t('duplicateDocumentName', { defaultValue: '文档名称已存在，请使用其他名称。' }) }
    }

    const nextDocument: LiteWikiDocument = {
      contentType: editorState.contentType as LiteWikiDocumentContentType,
      createdAt: activeEntity?.kind === 'document' ? activeEntity.createdAt : now,
      id: originalDocumentId ?? editorState.id,
      kind: 'document',
      canonicalPath: nextPath,
      parentId,
      slug,
      source: editorState.source,
      ...(activeEntity?.system ? { system: true } : {}),
      title: normalizedTitle,
      updatedAt: now,
    }

    try {
      const documentMutation = domain.commitDocumentWorkspaceMutation({
        nextDocuments: originalDocumentId
          ? state.domain.documents.map((document) => (document.id === originalDocumentId ? nextDocument : document))
          : [nextDocument, ...state.domain.documents],
        previousDocuments: state.domain.documents,
        updatedAt: now,
        userComponents: state.domain.userComponents,
      })
      const persistedDocument =
        documentMutation.documents.find((document) => document.id === nextDocument.id) ?? nextDocument
      const nextActivePath = persistedDocument.canonicalPath

      return {
        action: {
          activeEntityPath: nextActivePath,
          documents: documentMutation.documents,
          editorState: buildEditorState(persistedDocument),
          openTabs: prependUniquePath(
            state.session.openTabs.map((path) => {
              const previousDocument = state.domain.documents.find((document) => document.canonicalPath === path)
              return previousDocument?.id === nextDocument.id
                ? nextActivePath
                : (documentMutation.documents.find((document) => document.id === previousDocument?.id)?.canonicalPath ??
                    path)
            }),
            nextActivePath,
          ),
          isEditing: options.keepEditing === true,
          type: 'entity/commit',
          userComponents: documentMutation.userComponents,
          userStyles: state.domain.userStyles,
        },
      }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }

  if (editorState.kind === 'style') {
    const nextStyle: LiteWikiUserStyleEntity = {
      contentType: 'text/css',
      createdAt: activeEntity?.kind === 'style' ? activeEntity.createdAt : now,
      id: editorState.id,
      kind: 'style',
      parent: null,
      path: editorState.path as LiteWikiLocalStylePath,
      source: editorState.source,
      ...(activeEntity?.system ? { system: true } : {}),
      title: normalizedTitle || t('untitledEntry'),
      updatedAt: now,
    }

    return {
      action: {
        activeEntityPath: nextStyle.path,
        documents: state.domain.documents,
        editorState: buildEditorState(nextStyle),
        openTabs: prependUniquePath(state.session.openTabs, nextStyle.path),
        isEditing: options.keepEditing === true,
        type: 'entity/commit',
        userComponents: state.domain.userComponents,
        userStyles:
          editorState.mode === 'new'
            ? [nextStyle, ...state.domain.userStyles]
            : state.domain.userStyles.map((style) => (style.path === nextStyle.path ? nextStyle : style)),
      },
    }
  }

  let nextComponentPath: LiteWikiComponentPath
  try {
    nextComponentPath = createDraftComponentPath(editorState, t)
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }

  const originalPath = editorState.originalPath as LiteWikiComponentPath | null
  if (
    state.domain.userComponents.some(
      (component) => component.path === nextComponentPath && component.path !== (originalPath ?? nextComponentPath),
    )
  ) {
    return { error: t('duplicateComponentFileName') }
  }

  const nextComponent: LiteWikiUserComponentEntity = {
    contentType: editorState.contentType as LiteWikiUserComponentContentType,
    createdAt: activeEntity?.kind === 'component' ? activeEntity.createdAt : now,
    id: domain.getComponentRelativePath(nextComponentPath),
    kind: 'component',
    parent: editorState.parent as LiteWikiUserComponentEntity['parent'],
    path: nextComponentPath,
    previewSource: editorState.previewSource,
    source: editorState.source,
    ...(activeEntity?.system ? { system: true } : {}),
    title: normalizeComponentEditorTitle(editorState.title) || t('untitledEntry'),
    updatedAt: now,
  }
  const previousComponentPath = originalPath ?? (editorState.path as LiteWikiUserComponentEntity['path'])
  const nextOpenTabs = prependUniquePath(
    state.session.openTabs.map((path) => (path === previousComponentPath ? nextComponent.path : path)),
    nextComponent.path,
  )

  if (!originalPath) {
    return {
      action: {
        activeEntityPath: nextComponent.path,
        documents: state.domain.documents,
        editorState: buildEditorState(nextComponent),
        openTabs: nextOpenTabs,
        isEditing: options.keepEditing === true,
        type: 'entity/commit',
        userComponents: [nextComponent, ...state.domain.userComponents],
        userStyles: state.domain.userStyles,
      },
    }
  }

  try {
    const nextUserComponents = state.domain.userComponents.map((component) =>
      component.path === originalPath ? nextComponent : component,
    )
    const renamedWorkspace = domain.renameComponentReferencesInWorkspace({
      documents: state.domain.documents,
      newPath: nextComponent.path,
      oldPath: originalPath,
      userComponents: nextUserComponents,
    })

    return {
      action: {
        activeEntityPath: nextComponent.path,
        documents: renamedWorkspace.documents,
        editorState: buildEditorState(nextComponent),
        openTabs: nextOpenTabs,
        isEditing: options.keepEditing === true,
        type: 'entity/commit',
        userComponents: renamedWorkspace.userComponents,
        userStyles: state.domain.userStyles,
      },
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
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
        type: 'session/cancel',
      },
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
      type: 'session/cancel',
    },
  }
}

export function deleteActiveEntity(state: WorkspaceState, domain: WorkspaceDomainServices): WorkspaceCommandResult {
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
    return { error: error instanceof Error ? error.message : String(error) }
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
      userStyles,
    },
  }
}
