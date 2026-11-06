import { collectModuleRequests, rewriteModuleRequests, runtimeResolverAttributeKey } from '@lite-wiki/runtime'

/**
 * `with { resolver: '<name>' }` 导入属性的解析器 = 一个已注册的名称；纯数据，可随编译请求 postMessage 进 worker。
 * 名称由插件在 package.json `liteWiki.importResolvers` 声明，Preview 每次编译时从插件 manifest 收集；
 * 名称标记说明符按文档标题路径解析。
 */

/** resolver 名称不含 `:` 等分隔符，保证 `litewiki-resolver:<name>:<enc>` 的可逆解析。 */
export const previewImportResolverNamePattern = /^[a-z][a-z0-9-]*$/

const resolverResourceSpecifierPrefix = 'litewiki-resolver:'

/** 校验 resolver 名称（postMessage 边界的防御性检查）；非法即编程错误，直接抛错。 */
export function assertPreviewImportResolvers(names: readonly string[]): void {
  const seen = new Set<string>()
  for (const name of names) {
    if (typeof name !== 'string' || !previewImportResolverNamePattern.test(name)) {
      throw new Error(`Invalid preview import resolver name: ${String(name)}`)
    }
    if (seen.has(name)) throw new Error(`Duplicate preview import resolver name: ${name}`)
    seen.add(name)
  }
}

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
  error.translationKey = '@lite-wiki/preview:invalidResolverAttributeValue'
  error.values = { available: available || 'none', resolver: resolverName }
  return error
}
