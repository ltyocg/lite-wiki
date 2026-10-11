import type {TFunction} from 'i18next'
import {createInitialDraftBody, getComponentContentTypeExtension, normalizeTitle} from 'lw://system/features/wiki/lib/wiki-content.ts'
import {
  createComponentPath,
  createDocumentPath,
  createUniqueComponentPath,
  createUniqueDocumentPath,
  getComponentFileName,
  getComponentRelativePath,
  type LiteWikiComponentPath,
  type LiteWikiDocumentPath,
  type LiteWikiLocalStylePath
} from 'lw://system/features/wiki/lib/wiki-paths.ts'
import {suggestUntitledComponentTitle, suggestUntitledTitle} from 'lw://system/features/wiki/lib/wiki-storage.ts'
import type {
  EditorState,
  LiteWikiDocument,
  LiteWikiDocumentContentType,
  LiteWikiEntity,
  LiteWikiEntityPath,
  LiteWikiUserComponentContentType,
  LiteWikiUserComponentEntity,
  LiteWikiUserStyleEntity
} from 'lw://system/features/wiki/types.ts'
import type {LiteWikiFile} from 'lw://system/runtime/lite-wiki.js'

export function buildEditorState(entity: LiteWikiEntity): EditorState {
  return {
    contentType: entity.contentType,
    id: entity.id,
    kind: entity.kind,
    mode: 'edit',
    originalPath: entity.path,
    parent: entity.parent,
    path: entity.path,
    previewSource: entity.kind === 'component' ? entity.previewSource : '',
    source: entity.source,
    title: entity.title,
  }
}

export function createPageSnapshotSignature(options: {
  documents: LiteWikiDocument[]
  userComponents: LiteWikiUserComponentEntity[]
  userStyles: LiteWikiUserStyleEntity[]
  varFiles: LiteWikiFile[]
}): string {
  return JSON.stringify({
    documents: options.documents.map((document) => ({
      contentType: document.contentType,
      parent: document.parent ?? null,
      path: document.path,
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

export function createNewEditorState(options: {
  id: string
  kind: LiteWikiEntity['kind']
  parent?: LiteWikiDocumentPath | LiteWikiComponentPath | null
  t: TFunction
  title?: string
}): EditorState {
  const title =
    normalizeTitle(
      options.title ??
        (options.kind === 'component' ? suggestUntitledComponentTitle(options.t) : suggestUntitledTitle(options.t)),
    ) || options.t('untitledEntry')

  return {
    contentType: options.kind === 'component' ? 'text/tsx' : options.kind === 'style' ? 'text/css' : 'text/mdx',
    id: options.id,
    kind: options.kind,
    mode: 'new',
    originalPath: null,
    parent: options.parent ?? null,
    path:
      options.kind === 'component'
        ? createComponentPath(options.id)
        : options.kind === 'style'
          ? (options.id as LiteWikiLocalStylePath)
          : createDocumentPath(options.id),
    previewSource: '',
    source:
      options.kind === 'component'
        ? createInitialComponentSource(title)
        : options.kind === 'style'
          ? ''
          : createInitialDraftBody(title, options.t),
    title,
  }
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
    return {
      contentType: editorState.contentType as LiteWikiDocumentContentType,
      createdAt: now,
      id: editorState.id,
      kind: 'document',
      parent: editorState.parent as LiteWikiDocumentPath | null,
      path: editorState.path as LiteWikiDocumentPath,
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

export function normalizeComponentEditorTitle(title: string): string {
  return normalizeTitle(title).replace(/\.(jsx|tsx)$/i, '')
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

export function createDraftComponentPath(
  editorState: Pick<EditorState, 'contentType' | 'kind' | 'path' | 'title'>,
  t: TFunction,
): LiteWikiComponentPath {
  if (editorState.kind !== 'component') {
    throw new Error('仅组件支持文件名路径推导。')
  }

  const componentTitle = normalizeComponentEditorTitle(editorState.title) || t('untitledEntry')
  if (/[\\/]/.test(componentTitle)) {
    throw new Error(t('invalidComponentName'))
  }

  const componentDirectory = getComponentDirectory(editorState.path as LiteWikiComponentPath)
  const extension = getComponentContentTypeExtension(editorState.contentType as LiteWikiUserComponentContentType)
  const nextRelativePath = componentDirectory
    ? `${componentDirectory}/${componentTitle}${extension}`
    : `${componentTitle}${extension}`

  return createComponentPath(nextRelativePath)
}

export function isEditorDirty(editorState: EditorState, activeEntity: LiteWikiEntity | null): boolean {
  if (editorState.mode === 'new') return true
  if (!activeEntity) return false
  return (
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
    documents.map((document) => document.path),
    suggestUntitledTitle(t),
  )
}

export function createNextDocumentNameInParent(
  documents: LiteWikiDocument[],
  t: TFunction,
  parent: LiteWikiDocumentPath | null,
): LiteWikiDocumentPath {
  return createUniqueDocumentPath(
    documents.map((document) => document.path),
    parent ? `${parent}/${suggestUntitledTitle(t)}` : suggestUntitledTitle(t),
  )
}

export function createNextComponentFileName(userComponents: LiteWikiUserComponentEntity[], t: TFunction): string {
  return getComponentFileName(
    createUniqueComponentPath(
      userComponents.map((component) => component.path),
      suggestUntitledComponentTitle(t),
    ),
  )
}

export function createNextComponentFilePathInDirectory(
  userComponents: LiteWikiUserComponentEntity[],
  t: TFunction,
  directory: string,
): string {
  const existingPaths = new Set(userComponents.map((component) => component.path))
  const initialFileName = getComponentFileName(createUniqueComponentPath([], suggestUntitledComponentTitle(t)))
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

export function replaceDocumentWithPathUpdate(
  documents: LiteWikiDocument[],
  nextDocument: LiteWikiDocument,
  originalPath: LiteWikiDocumentPath | null,
): LiteWikiDocument[] {
  if (!originalPath) {
    return [nextDocument, ...documents]
  }

  return documents.map((document) => {
    if (document.path === originalPath) {
      return nextDocument
    }
    if (document.parent === originalPath) {
      return {
        ...document,
        parent: nextDocument.path,
      }
    }
    return document
  })
}

export function canLeaveCurrentEditor(isDirty: boolean, t: TFunction): boolean {
  return !isDirty || window.confirm(t('confirmDiscardDraft'))
}

export function prependUniquePath(paths: LiteWikiEntityPath[], path: LiteWikiEntityPath): LiteWikiEntityPath[] {
  return [path, ...paths.filter((currentPath) => currentPath !== path)]
}

export function findEntityByPath(
  path: LiteWikiEntityPath | null,
  documents: LiteWikiDocument[],
  userComponents: LiteWikiUserComponentEntity[],
  userStyles: LiteWikiUserStyleEntity[],
): LiteWikiEntity | null {
  if (!path) return null
  return (
    documents.find((document) => document.path === path) ??
    userComponents.find((component) => component.path === path) ??
    userStyles.find((style) => style.path === path) ??
    null
  )
}

export function upsertEntity<T extends LiteWikiEntity>(entities: T[], entity: T): T[] {
  const existingIndex = entities.findIndex((currentEntity) => currentEntity.path === entity.path)
  if (existingIndex === -1) {
    return [entity, ...entities]
  }

  const nextEntities = [...entities]
  nextEntities[existingIndex] = entity
  return nextEntities
}

function createInitialComponentSource(title: string): string {
  return `export default function ${normalizeComponentExportName(title)}() {
  return (
    <div></button>
  )
}`
}

function normalizeComponentExportName(title: string): string {
  return (
    title
      .replace(/[^A-Za-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
      .join('') || 'UserComponent'
  )
}

function getComponentDirectory(path: LiteWikiComponentPath): string {
  const relativePath = getComponentRelativePath(path)
  const pathSegments = relativePath.split('/').filter(Boolean)
  pathSegments.pop()
  return pathSegments.join('/')
}
