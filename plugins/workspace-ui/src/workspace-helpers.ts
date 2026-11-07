import type { Resource } from '@lite-wiki/core'
import type {
  LiteWikiDocument,
  LiteWikiDocumentContentType,
  LiteWikiEntity,
  LiteWikiUserComponentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity,
  WikiDomainError,
  WikiDomainServices
} from '@lite-wiki/wiki-domain/helpers'
import {
  createComponentPath,
  createComponentResourceId,
  createDocumentPath,
  createDocumentSlug,
  createInitialComponentSource,
  createInitialDraftBody,
  createUniqueComponentPath,
  createUniqueDocumentPath,
  getComponentContentTypeExtension,
  getComponentExportName,
  getComponentFileName,
  getDocumentSlug,
  normalizeTitle,
  suggestUntitledComponentTitle,
  suggestUntitledTitle
} from '@lite-wiki/wiki-domain/helpers'
import type { TFunction } from 'i18next'
import { createWorkspaceState, type EditorState, type WorkspaceState } from './workspace-state.ts'

export function buildEditorState(entity: LiteWikiEntity): EditorState {
  return {
    contentType: entity.contentType,
    id: entity.id,
    kind: entity.kind,
    mode: 'edit',
    originalPath: getEntityPath(entity),
    parent: entity.kind === 'document' ? entity.parentId : null,
    path: getEntityPath(entity),
    previewSource: entity.kind === 'component' ? entity.previewSource : '',
    source: entity.source,
    title: entity.title
  }
}

export function createNewEditorState(options: {
  id: string
  kind: LiteWikiEntity['kind']
  parent?: string | null
  path?: string
  t: TFunction
  title?: string
}): EditorState {
  const title =
    normalizeTitle(
      options.title ??
        (options.kind === 'component' ? suggestUntitledComponentTitle() : suggestUntitledTitle(options.t))
    ) || options.t('untitledEntry')

  if (options.kind !== 'document' && options.path === undefined) {
    throw new Error('Component and style drafts require an explicit path.')
  }

  return {
    contentType: options.kind === 'component' ? 'text/tsx' : options.kind === 'style' ? 'text/css' : 'text/mdx',
    id: options.id,
    kind: options.kind,
    mode: 'new',
    originalPath: null,
    parent: options.parent ?? null,
    path: options.path ?? createDocumentPath(title),
    previewSource: '',
    source:
      options.kind === 'component'
        ? createInitialComponentSource(title)
        : options.kind === 'style'
          ? ''
          : createInitialDraftBody(title, options.t),
    title
  }
}

export function normalizeComponentEditorTitle(title: string): string {
  return normalizeTitle(title).replace(/\.(jsx|tsx)$/i, '')
}

export function createDraftComponentPath(
  editorState: Pick<EditorState, 'contentType' | 'kind' | 'path' | 'title'>,
  t: TFunction
): string {
  if (editorState.kind !== 'component') {
    throw new Error('Path derivation from file names is only supported for components.')
  }

  const componentTitle = normalizeComponentEditorTitle(editorState.title) || t('untitledEntry')
  if (/[\\/]/.test(componentTitle)) {
    throw new Error(t('invalidComponentName'))
  }
  try {
    getComponentExportName(componentTitle)
  } catch {
    throw new Error(t('invalidComponentName'))
  }

  const componentDirectory = getComponentDirectory(editorState.path)
  const extension = getComponentContentTypeExtension(editorState.contentType as LiteWikiUserComponentContentType)
  const nextRelativePath = componentDirectory
    ? `${componentDirectory}/${componentTitle}${extension}`
    : `${componentTitle}${extension}`

  return createComponentPath(nextRelativePath)
}

export function createNextDocumentNameInParent(
  documents: LiteWikiDocument[],
  t: TFunction,
  parent: string | null
): string {
  return createUniqueDocumentPath(
    documents.map((document) => document.canonicalPath),
    parent ? `${parent}/${suggestUntitledTitle(t)}` : suggestUntitledTitle(t)
  )
}

export function createNextComponentFileName(userComponents: LiteWikiUserComponentEntity[]): string {
  return getComponentFileName(
    createUniqueComponentPath(
      userComponents.map((component) => component.path),
      suggestUntitledComponentTitle()
    )
  )
}

export function createNextComponentFilePathInDirectory(
  userComponents: LiteWikiUserComponentEntity[],
  directory: string
): string {
  const existingPaths = new Set(userComponents.map((component) => component.path))
  const initialFileName = getComponentFileName(createUniqueComponentPath([], suggestUntitledComponentTitle()))
  const fileNameMatch = /^(.*?)(\.(?:jsx|tsx))$/i.exec(initialFileName)
  const baseFileName = fileNameMatch?.[1] ?? 'Component'
  const extension = fileNameMatch?.[2] ?? '.tsx'

  let candidateFileName = initialFileName
  let candidateRelativePath = directory ? `${directory}/${candidateFileName}` : candidateFileName
  let index = 2

  while (existingPaths.has(createComponentPath(candidateRelativePath))) {
    candidateFileName = `${baseFileName}-${index}${extension}`
    candidateRelativePath = directory ? `${directory}/${candidateFileName}` : candidateFileName
    index += 1
  }

  return candidateRelativePath
}

/** 标签页按打开顺序排列:已在列表中的条目保持原位,新条目追加到末尾。 */
export function appendUniquePath(paths: string[], path: string): string[] {
  return paths.includes(path) ? paths : [...paths, path]
}

/** 重命名时原位替换标签路径；路径没有变化就复用原数组。 */
export function updateOpenTabs(
  paths: string[],
  pathChanges: ReadonlyMap<string, string>,
  activePath: string
): string[] {
  const nextPaths = paths.map((path) => pathChanges.get(path) ?? path)
  const unchanged = nextPaths.every((path, index) => path === paths[index])
  return appendUniquePath(unchanged ? paths : nextPaths, activePath)
}

/** 把领域校验错误翻译成用户可见文案；key 由文案归属插件在错误上声明，无 key 的错误原样返回 message。 */
export function formatDomainError(error: unknown, t: TFunction): string {
  const domainError = error as WikiDomainError | null
  if (domainError?.translationKey) {
    return t(domainError.translationKey, domainError.values ?? {})
  }
  return error instanceof Error ? error.message : String(error)
}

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
    activeDraft: initialEditorState,
    activeEntityPath: initialWorkspace.activeEntityPath,
    documents: initialWorkspace.documents,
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
      id: createComponentResourceId(editorState.path),
      kind: 'style',
      path: editorState.path,
      title: editorState.path
    }
  }

  return {
    ...metadata,
    contentType: editorState.contentType as LiteWikiUserComponentContentType,
    id: createComponentResourceId(editorState.path),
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

export function canLeaveCurrentEditor(isDirty: boolean, t: TFunction): boolean {
  return !isDirty || window.confirm(t('confirmDiscardDraft'))
}

export function getEntityPath(entity: LiteWikiEntity): string {
  return entity.kind === 'document' ? entity.canonicalPath : entity.path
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

export function getActiveEntity(state: WorkspaceState): LiteWikiEntity | null {
  return findEntityByPath(
    state.session.activeEntityPath,
    state.domain.documents,
    state.domain.userComponents,
    state.domain.userStyles
  )
}

export function getEntityMap(state: Pick<WorkspaceState, 'domain'>): Map<string, LiteWikiEntity> {
  const entityMap = new Map<string, LiteWikiEntity>()
  for (const document of state.domain.documents) entityMap.set(document.canonicalPath, document)
  for (const component of state.domain.userComponents) entityMap.set(component.path, component)
  for (const style of state.domain.userStyles) entityMap.set(style.path, style)
  return entityMap
}

export function upsertEntity<T extends LiteWikiEntity>(entities: T[], entity: T): T[] {
  const existingIndex = entities.findIndex((currentEntity) => getEntityPath(currentEntity) === getEntityPath(entity))
  if (existingIndex === -1) {
    return [entity, ...entities]
  }

  return entities[existingIndex] === entity ? entities : entities.with(existingIndex, entity)
}

function getComponentDirectory(path: string): string {
  const relativePath = path
  const lastSlash = relativePath.lastIndexOf('/')
  return lastSlash >= 0 ? relativePath.slice(0, lastSlash) : ''
}
