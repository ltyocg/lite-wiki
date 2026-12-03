import {
  collectDynamicImportDiagnostics,
  collectModuleRequests,
  collectModuleSpecifiers,
  collectStaticImportStatements,
  type ModuleRequest,
  type ModuleRequestAttributes,
  rewriteModuleRequests,
  rewriteModuleSpecifiers,
  type StaticImportStatement
} from '@lite-wiki/runtime'
import {
  createComponentPath,
  createComponentResourceId,
  createLocalStylePath,
  getComponentRelativePath,
  parseComponentReference,
  parseComponentResourceId,
  parseStyleReference
} from './wiki-paths.ts'

const localCssModuleSuffix = '.module.css'

export {
  collectDynamicImportDiagnostics,
  collectModuleRequests,
  collectModuleSpecifiers,
  collectStaticImportStatements,
  rewriteModuleRequests,
  rewriteModuleSpecifiers
}
export type { ModuleRequest, ModuleRequestAttributes, StaticImportStatement }

export function resolveComponentDependencyPath(specifier: string, originPath?: string): string | null {
  const resource = parseComponentResourceId(specifier)
  if (resource?.kind === 'component') return resource.path
  const relativePath = resolveRelativeLocalComponentPath(specifier, originPath)
  if (relativePath)
    try {
      return createComponentPath(relativePath)
    } catch {
      return null
    }
  return parseComponentReference(specifier)?.path ?? null
}

export function resolveLocalCssModuleFilePath(specifier: string, originPath?: string): string | null {
  const resource = parseComponentResourceId(specifier)
  if (resource?.kind === 'style') return resource.path
  if (isAbsoluteStyleSpecifier(specifier)) return parseStyleReference(specifier)?.path ?? null
  const relativePath = resolveRelativeLocalComponentPath(specifier, originPath)
  if (!relativePath || !relativePath.endsWith(localCssModuleSuffix)) return null
  try {
    return createLocalStylePath(relativePath)
  } catch {
    return null
  }
}

export function isRelativeImportSpecifier(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../')
}

/** 声明式 Wiki 资源或组件相对导入；文档 ID 不是文件地址。 */
export function resolveWikiResourceImport(specifier: string, importerId: string): string | null {
  const resource = parseComponentResourceId(specifier)
  if (resource) return createComponentResourceId(resource.path)
  const importer = parseComponentResourceId(importerId)
  if (!importer || !isRelativeImportSpecifier(specifier)) return null
  const path =
    resolveLocalCssModuleFilePath(specifier, importer.path) ?? resolveComponentDependencyPath(specifier, importer.path)
  return path === null ? null : createComponentResourceId(path)
}

export function rewriteComponentImportSpecifier(options: {
  nextPath: string
  originPath: string | undefined
  specifier: string
}): string {
  if (parseComponentResourceId(options.specifier) !== null) return createComponentResourceId(options.nextPath)
  if (isRelativeImportSpecifier(options.specifier)) {
    if (!options.originPath) return options.specifier
    return createRelativeImportSpecifier(getComponentRelativePath(options.originPath), options.nextPath)
  }
  return options.nextPath
}

export function rewriteLocalStyleImportSpecifier(options: {
  nextPath: string
  originPath: string | undefined
  specifier: string
}): string {
  if (parseComponentResourceId(options.specifier) !== null) return createComponentResourceId(options.nextPath)
  if (isRelativeImportSpecifier(options.specifier)) {
    if (!options.originPath) return options.specifier

    return createRelativeImportSpecifier(getComponentRelativePath(options.originPath), options.nextPath)
  }

  return options.nextPath
}

export function createRelativeImportSpecifier(fromFilePath: string, toFilePath: string): string {
  const fromSegments = splitPathSegments(fromFilePath)
  const toSegments = splitPathSegments(toFilePath)
  fromSegments.pop()
  let sharedLength = 0
  while (
    sharedLength < fromSegments.length &&
    sharedLength < toSegments.length &&
    fromSegments[sharedLength] === toSegments[sharedLength]
  )
    sharedLength += 1
  const relativeSegments = [...fromSegments.slice(sharedLength).map(() => '..'), ...toSegments.slice(sharedLength)]
  const relativePath = relativeSegments.join('/')
  return relativePath.startsWith('.') ? relativePath : `./${relativePath}`
}

function splitPathSegments(value: string): string[] {
  return value.split('/').filter(Boolean)
}

function resolveRelativeLocalComponentPath(specifier: string, originPath?: string): string | null {
  if (!originPath || !isRelativeImportSpecifier(specifier)) return null
  return resolveLocalComponentRelativePath(getComponentRelativePath(originPath), specifier)
}

function isAbsoluteStyleSpecifier(specifier: string): boolean {
  return (
    !isRelativeImportSpecifier(specifier) &&
    specifier.endsWith(localCssModuleSuffix) &&
    parseStyleReference(specifier) !== null
  )
}

function resolveLocalComponentRelativePath(fromFilePath: string, specifier: string): string | null {
  const resolvedSegments = splitPathSegments(fromFilePath)
  resolvedSegments.pop()
  for (const segment of specifier.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (resolvedSegments.length === 0) return null
      resolvedSegments.pop()
      continue
    }
    resolvedSegments.push(segment)
  }
  return resolvedSegments.join('/')
}
