import {
  collectModuleRequests,
  iterateModuleRequests,
  type ModuleRequest,
  rewriteModuleRequests,
  runtimeResolverAttributeKey
} from '@lite-wiki/runtime'
import { assertPreviewImportResolvers, previewImportResolverNamePattern } from '../plugins/manifest.ts'

/**
 * `with { resolver: '<name>' }` 导入属性的解析器 = 一个已注册的名称；纯数据，可随编译请求 postMessage 进 worker。
 * 名称由插件在 package.json `liteWiki.importResolvers` 声明，编译底座每次编译时从插件 manifest 收集；
 * 名称标记说明符按文档标题路径解析。
 */

const resolverResourceSpecifierPrefix = 'litewiki-resolver:'

export function createPreviewResolverNameSet(names: readonly string[]): ReadonlySet<string> {
  assertPreviewImportResolvers(names)
  return new Set(names)
}

export function createResolverResourceSpecifier(name: string, resourceId: string): string {
  return `${resolverResourceSpecifierPrefix}${name}:${encodeURIComponent(resourceId)}`
}

/** 纯结构解析，不查注册表；未注册的名称由调用方查名称集合判定。 */
export function parseResolverResourceSpecifier(specifier: string): { name: string; resourceId: string } | null {
  if (!specifier.startsWith(resolverResourceSpecifierPrefix)) return null
  const separatedAt = specifier.indexOf(':', resolverResourceSpecifierPrefix.length)
  if (separatedAt === -1) return null
  const name = specifier.slice(resolverResourceSpecifierPrefix.length, separatedAt)
  if (!previewImportResolverNamePattern.test(name)) return null
  try {
    return { name, resourceId: decodeURIComponent(specifier.slice(separatedAt + 1)) }
  } catch {
    return null
  }
}

/**
 * 把 `with { resolver: '<name>' }` 导入改写为内部说明符 `litewiki-resolver:<name>:<enc(path)>`
 * 并剥离 resolver attribute；值未注册时抛带翻译信息的编译错误。
 */
export function normalizeImportResolverAttributes(source: string, resolverNames: ReadonlySet<string>): string {
  for (const request of collectModuleRequests(source)) {
    const resolverName = request.attributes[runtimeResolverAttributeKey]
    if (resolverName !== undefined && !resolverNames.has(resolverName)) {
      throw createUnsupportedResolverAttributeError(resolverName, resolverNames)
    }
  }
  return rewriteModuleRequests(
    source,
    (request) => {
      const resolverName = request.attributes[runtimeResolverAttributeKey]
      return resolverName !== undefined ? createResolverResourceSpecifier(resolverName, request.specifier) : null
    },
    { removeAttribute: runtimeResolverAttributeKey }
  )
}

/** 同一说明符 + attributes 组合的请求键；Worker 编译层与主线程 URL 组装共用同一格式。 */
export function createPreviewModuleRequestKey(request: ModuleRequest): string {
  return `${request.specifier}\0${JSON.stringify(Object.entries(request.attributes).toSorted())}`
}

/** 错误字段与预览诊断形状一致（origin/reason/translationKey/values），供错误卡片直接消费。 */
function createUnsupportedResolverAttributeError(resolverName: string, resolverNames: ReadonlySet<string>): Error {
  const available = [...resolverNames].join(', ')
  const message = `Unsupported resolver import attribute value: ${resolverName} (available: ${available || 'none'})`
  const error = new Error(message) as Error & {
    origin?: string
    reason?: string
    translationKey?: string
    values?: Record<string, string>
  }
  error.origin = 'lite-wiki:resolver-import'
  error.reason = message
  error.translationKey = '@lite-wiki/workspace-ui:invalidResolverAttributeValue'
  error.values = { available: available || 'none', resolver: resolverName }
  return error
}

/**
 * 标准导入属性的编译器通行证：MDX/JSX 编译器尚不支持 import attributes 语法，
 * 编译前把 attributes 暂时编码进模块说明符，编译后再恢复。
 */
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
