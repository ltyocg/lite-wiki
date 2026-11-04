import type {
  LiteWikiDocument,
  LiteWikiEntity,
  LiteWikiUserComponentContentType,
  LiteWikiUserComponentEntity,
  WikiDomainError
} from '@lite-wiki/wiki-domain/helpers'
import {
  createComponentPath,
  createDocumentPath,
  createInitialComponentSource,
  createInitialDraftBody,
  createUniqueComponentPath,
  createUniqueDocumentPath,
  getComponentContentTypeExtension,
  getComponentExportName,
  getComponentFileName,
  normalizeTitle,
  suggestUntitledComponentTitle,
  suggestUntitledTitle
} from '@lite-wiki/wiki-domain/helpers'
import type { TFunction } from 'i18next'
import type { EditorState } from './workspace-state.ts'

export function buildEditorState(entity: LiteWikiEntity): EditorState {
  const path = entity.kind === 'document' ? entity.canonicalPath : entity.path
  const parent = entity.kind === 'document' ? entity.parentId : null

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

function getComponentDirectory(path: string): string {
  const relativePath = path
  const lastSlash = relativePath.lastIndexOf('/')
  return lastSlash >= 0 ? relativePath.slice(0, lastSlash) : ''
}
