import type { ResourceId } from '@lite-wiki/core'
import type { LiteWikiDocument, LiteWikiEntity } from '@lite-wiki/document-organization/document-model.ts'
import { createDocumentPath, createUniqueDocumentPath } from '@lite-wiki/document-organization/document-paths.ts'
import { suggestUntitledComponentTitle, suggestUntitledTitle } from '@lite-wiki/document-organization/wiki-storage.ts'
import { createInitialComponentSource, getComponentExportName } from '@lite-wiki/wiki-domain/component-template.ts'
import type { LiteWikiUserComponentContentType, LiteWikiUserComponentEntity } from '@lite-wiki/wiki-domain/types.ts'
import {
  createInitialDraftBody,
  getComponentContentTypeExtension,
  normalizeTitle,
} from '@lite-wiki/wiki-domain/wiki-content.ts'
import {
  createComponentPath,
  createUniqueComponentPath,
  getComponentFileName,
} from '@lite-wiki/wiki-domain/wiki-paths.ts'
import type { TFunction } from 'i18next'
import type { EditorState } from './workspace-state.ts'

export function buildEditorState(entity: LiteWikiEntity): EditorState {
  const path = entity.kind === 'document' ? entity.canonicalPath : entity.path
  const parent = entity.kind === 'document' ? entity.parentId : entity.parent

  return {
    contentType: entity.contentType,
    id: entity.id,
    kind: entity.kind,
    mode: 'edit',
    originalPath: path,
    parent,
    path,
    previewSource: entity.kind === 'component' ? entity.previewSource : '',
    source: entity.source,
    title: entity.title,
  }
}

export function createNewEditorState(options: {
  id: string
  kind: LiteWikiEntity['kind']
  parent?: ResourceId | null
  path?: string
  t: TFunction
  title?: string
}): EditorState {
  const title =
    normalizeTitle(
      options.title ??
        (options.kind === 'component' ? suggestUntitledComponentTitle() : suggestUntitledTitle(options.t)),
    ) || options.t('untitledEntry')

  return {
    contentType: options.kind === 'component' ? 'text/tsx' : options.kind === 'style' ? 'text/css' : 'text/mdx',
    id: options.id,
    kind: options.kind,
    mode: 'new',
    originalPath: null,
    parent: options.parent ?? null,
    path:
      options.path ??
      (options.kind === 'component'
        ? createComponentPath(options.id)
        : options.kind === 'style'
          ? options.id
          : createDocumentPath(title)),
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

export function normalizeComponentEditorTitle(title: string): string {
  return normalizeTitle(title).replace(/\.(jsx|tsx)$/i, '')
}

export function createDraftComponentPath(
  editorState: Pick<EditorState, 'contentType' | 'kind' | 'path' | 'title'>,
  t: TFunction,
): ResourceId {
  if (editorState.kind !== 'component') {
    throw new Error('仅组件支持文件名路径推导。')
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
  parent: string | null,
): string {
  return createUniqueDocumentPath(
    documents.map((document) => document.canonicalPath),
    parent ? `${parent}/${suggestUntitledTitle(t)}` : suggestUntitledTitle(t),
  )
}

export function createNextComponentFileName(userComponents: LiteWikiUserComponentEntity[]): string {
  return getComponentFileName(
    createUniqueComponentPath(
      userComponents.map((component) => component.path),
      suggestUntitledComponentTitle(),
    ),
  )
}

export function createNextComponentFilePathInDirectory(
  userComponents: LiteWikiUserComponentEntity[],
  directory: string,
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

export function prependUniquePath(paths: string[], path: string): string[] {
  return [path, ...paths.filter((currentPath) => currentPath !== path)]
}

function getComponentDirectory(path: ResourceId): string {
  const relativePath = path
  const lastSlash = relativePath.lastIndexOf('/')
  return lastSlash >= 0 ? relativePath.slice(0, lastSlash) : ''
}
