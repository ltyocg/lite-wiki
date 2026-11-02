import {
  collectDynamicImportDiagnostics,
  collectModuleRequests,
  collectModuleSpecifiers,
  collectStaticImportStatements,
  iterateModuleRequests,
  type ModuleRequest,
  type ModuleRequestAttributes,
  rewriteModuleRequests,
  rewriteModuleSpecifiers,
  type StaticImportStatement
} from '@lite-wiki/runtime'
import { isLiteWikiBundleName, liteWikiBundleNames, type LiteWikiResourceBundleName } from './content-bundles.ts'
import type { WikiDomainError } from './domain-errors.ts'
import {
  createComponentPath,
  createLocalStylePath,
  getComponentRelativePath,
  parseComponentReference,
  parseStyleReference
} from './wiki-paths.ts'

const localCssModuleSuffix = '.module.css'
const liteWikiBundleResourceSpecifierPrefix = 'litewiki-bundle:'

export {
  collectDynamicImportDiagnostics,
  collectModuleRequests,
  collectModuleSpecifiers,
  collectStaticImportStatements,
  rewriteModuleRequests,
  rewriteModuleSpecifiers
}
export type { ModuleRequest, ModuleRequestAttributes, StaticImportStatement }

export function normalizeLiteWikiImportAttributes(source: string): string {
  for (const request of collectModuleRequests(source)) {
    const bundleName = request.attributes.bundle
    if (bundleName !== undefined && !isLiteWikiBundleName(bundleName)) {
      throw createInvalidBundleAttributeError(bundleName)
    }
  }
  return rewriteModuleRequests(
    source,
    (request) =>
      isLiteWikiBundleName(request.attributes.bundle)
        ? createLiteWikiBundleResourceSpecifier(request.attributes.bundle, request.specifier)
        : null,
    { removeAttribute: 'bundle' }
  )
}

const compilerAttributeSpecifierPrefix = 'litewiki-attributes:'

/** 将标准 import attributes 暂时编码为模块 specifier，绕过当前 MDX/JSX 编译器的语法限制。 */
export function normalizeModuleAttributesForCompiler(source: string): string {
  return rewriteModuleRequests(
    source,
    (request) =>
      request.attributeEntries.length > 0
        ? `${compilerAttributeSpecifierPrefix}${encodeURIComponent(
            JSON.stringify({
              entries: request.attributeEntries.map(({ key, value }) => ({ key, value })),
              specifier: request.specifier
            })
          )}`
        : null,
    { removeAllAttributes: true }
  )
}

/** 恢复编译器阶段暂存的标准 import attributes；LiteWiki 专用 attribute 不会在这里重新出现。 */
export function restoreModuleAttributesAfterCompiler(source: string): string {
  const edits: Array<{ end: number; replacement: string; start: number }> = []
  for (const request of iterateModuleRequests(source)) {
    if (!request.specifier.startsWith(compilerAttributeSpecifierPrefix)) continue
    let decoded: { entries: Array<{ key: string; value: string }>; specifier: string }
    try {
      decoded = JSON.parse(
        decodeURIComponent(request.specifier.slice(compilerAttributeSpecifierPrefix.length))
      ) as typeof decoded
    } catch {
      continue
    }
    const attributeText = decoded.entries.map(({ key, value }) => `${key}: ${JSON.stringify(value)}`).join(', ')
    edits.push({
      end: request.specifierEnd,
      replacement: decoded.specifier,
      start: request.specifierStart
    })
    edits.push({
      end: request.specifierEnd + 1,
      replacement:
        request.attributeSyntax === 'dynamic' ? `, { with: { ${attributeText} } }` : ` with { ${attributeText} }`,
      start: request.specifierEnd + 1
    })
  }
  edits.sort((left, right) => right.start - left.start)
  let restoredSource = source
  for (const edit of edits) {
    restoredSource = `${restoredSource.slice(0, edit.start)}${edit.replacement}${restoredSource.slice(edit.end)}`
  }
  return restoredSource
}

export function createLiteWikiBundleResourceSpecifier(bundle: LiteWikiResourceBundleName, resourceId: string): string {
  return `${liteWikiBundleResourceSpecifierPrefix}${bundle}:${encodeURIComponent(resourceId)}`
}

export function parseLiteWikiBundleResourceSpecifier(specifier: string): {
  bundle: LiteWikiResourceBundleName
  resourceId: string
} | null {
  if (!specifier.startsWith(liteWikiBundleResourceSpecifierPrefix)) return null
  const separatedAt = specifier.indexOf(':', liteWikiBundleResourceSpecifierPrefix.length)
  if (separatedAt === -1) return null
  const bundle = specifier.slice(liteWikiBundleResourceSpecifierPrefix.length, separatedAt)
  if (!isLiteWikiBundleName(bundle)) return null
  try {
    return { bundle, resourceId: decodeURIComponent(specifier.slice(separatedAt + 1)) }
  } catch {
    return null
  }
}

/** 错误字段与预览诊断形状一致（origin/reason/translationKey/values），供错误卡片直接消费。 */
function createInvalidBundleAttributeError(bundleName: string): Error {
  const message = `Unsupported bundle import attribute value: ${bundleName} (available: ${liteWikiBundleNames.join(', ')})`
  const error = new Error(message) as WikiDomainError & { origin?: string; reason?: string }
  error.origin = 'lite-wiki:bundle-import'
  error.reason = message
  error.translationKey = '@lite-wiki/wiki-domain:invalidBundleAttributeValue'
  error.values = { available: liteWikiBundleNames.join(', '), bundle: bundleName }
  return error
}

export function resolveComponentDependencyPath(specifier: string, originPath?: string): string | null {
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

export function rewriteComponentImportSpecifier(options: {
  nextPath: string
  originPath: string | undefined
  specifier: string
}): string {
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
