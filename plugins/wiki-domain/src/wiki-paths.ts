import { createWikiDomainError } from './domain-errors.ts'

const localStyleSuffix = '.module.css'
const fileLikeSegmentPattern = /\.(jsx|tsx|module\.css)$/i

export const wikiContentModuleProviderId = '@lite-wiki/wiki-domain'
export const documentsImportResolverName = 'documents'

export function wikiContentModuleId(entity: { id: string; kind: 'document' | 'component' | 'style' }): string {
  return entity.kind === 'document' ? `$:/wiki-content/documents/${entity.id}.js` : `${entity.id}.js`
}

/** 组件/样式松散资源的 ResourceId 前缀；路径部分即内容路径。 */
export const componentResourcePrefix = '$:/components/'

/**
 * 创建组件路径；路径即条目 title，层级由路径段派生。
 * 任何父路径段都不能是文件（.jsx/.tsx/.module.css 结尾），文件不能当目录。
 */
export function createComponentPath(path: string): string {
  const value = path.trim()
  assertComponentResourceId(value)
  return value
}

/** 组件/样式资源的 id 由内容路径派生：`$:/components/<路径>`。 */
export function createComponentResourceId(path: string): string {
  return componentResourcePrefix + path
}

export type ComponentResourceReference = {
  kind: 'component' | 'style'
  path: string
}

/** 解析 `$:/components/<路径>` 形式的资源 id；路径部分必须仍是合法的组件或样式路径。 */
export function parseComponentResourceId(id: string): ComponentResourceReference | null {
  if (!id.startsWith(componentResourcePrefix)) return null
  const path = id.slice(componentResourcePrefix.length)
  if (path === '') return null
  if (isComponentFilePath(path)) return { kind: 'component', path }
  if (path.endsWith(localStyleSuffix) && isValidStylePath(path)) return { kind: 'style', path }
  return null
}

/** 创建 CSS Module 路径；路径即条目 title，层级由路径段派生。 */
export function createLocalStylePath(path: string): string {
  const value = path.trim()
  assertStyleResourceId(value)
  return value
}

export function createDirectoryPath(path: string): string {
  const value = path.trim()
  if (
    /[\r\n\0]/.test(value) ||
    value
      .split('/')
      .some((segment) => !segment.trim() || segment === '.' || segment === '..' || fileLikeSegmentPattern.test(segment))
  ) {
    throw createWikiDomainError('Invalid component directory path: ' + value, 'directoryNameInvalid')
  }
  return value
}

export function parseComponentReference(value: string): { path: string; relativePath: string } | null {
  try {
    const path = createComponentPath(value)
    return { path, relativePath: path }
  } catch {
    return null
  }
}

export function parseStyleReference(value: string): { path: string; relativePath: string } | null {
  try {
    const path = createLocalStylePath(value)
    return { path, relativePath: path }
  } catch {
    return null
  }
}

export function getComponentRelativePath(path: string): string {
  assertComponentResourceId(path)
  return path
}

/** 组件/样式路径全局唯一；文档 title 不参与（唯一性由 canonicalPath 体系保证）。 */
export function assertUniqueContentPaths(paths: Iterable<string>): void {
  const seenPaths = new Set<string>()
  for (const path of paths) {
    if (seenPaths.has(path)) {
      throw new Error(`Duplicate content path: ${path}`)
    }
    seenPaths.add(path)
  }
}

function assertComponentResourceId(value: string): void {
  if (value === '') {
    throw createWikiDomainError('Component resource name cannot be empty.', 'componentNameEmpty')
  }
  if (/[\r\n]/.test(value)) {
    throw createWikiDomainError(
      `Component resource name cannot contain line breaks: ${value}`,
      'componentNameInvalid',
      {
        value
      }
    )
  }
  if (!/\.(jsx|tsx)$/i.test(value)) {
    throw createWikiDomainError(
      `Component resource name must end with .jsx or .tsx: ${value}`,
      'componentNameExtension',
      { value }
    )
  }
  assertParentSegmentsAreDirectories(value)
}

function assertStyleResourceId(value: string): void {
  if (value === '') {
    throw createWikiDomainError('Style resource name cannot be empty.', 'styleNameEmpty')
  }
  if (/[\r\n]/.test(value)) {
    throw createWikiDomainError(`Style resource name cannot contain line breaks: ${value}`, 'styleNameInvalid', {
      value
    })
  }
  if (!value.endsWith(localStyleSuffix)) {
    throw createWikiDomainError(`Style resource name must end with ${localStyleSuffix}: ${value}`, 'styleNameSuffix', {
      value
    })
  }
  assertParentSegmentsAreDirectories(value)
}

function assertParentSegmentsAreDirectories(value: string): void {
  const segments = value.split('/')
  if (segments.some((segment) => segment === '')) {
    throw new Error(`Resource path cannot contain empty segments: ${value}`)
  }
  for (const segment of segments.slice(0, -1)) {
    if (fileLikeSegmentPattern.test(segment)) {
      throw new Error(`Parent segments of a resource path cannot be files: ${value}`)
    }
  }
}

function hasValidParentSegments(value: string): boolean {
  const segments = value.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) return false
  for (let index = 0; index < segments.length - 1; index += 1) {
    if (fileLikeSegmentPattern.test(segments[index]!)) return false
  }
  return true
}

function isComponentFilePath(path: string): boolean {
  const value = path.trim()
  return value !== '' && !/[\r\n]/.test(value) && /\.(jsx|tsx)$/i.test(value) && hasValidParentSegments(value)
}

function isValidStylePath(path: string): boolean {
  const value = path.trim()
  return value !== '' && !/[\r\n]/.test(value) && value.endsWith(localStyleSuffix) && hasValidParentSegments(value)
}
