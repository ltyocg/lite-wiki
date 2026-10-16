import { assertPluginId } from '../plugin-types.ts'

/** LiteWiki 资源地址使用的自定义 URL scheme。 */
export const resourceUriPrefix = 'lw://'

/** 资源地址允许使用的顶层 host；host 的职责由应用架构固定。 */
export type ResourceHost = 'home' | 'system' | 'vendor' | 'state' | 'temp'

/** URL 解析后的资源地址，只保留资源身份所需的 host 和逻辑路径。 */
export interface ResourceAddress {
  /** 由 URL 规则生成的规范化资源 URI。 */
  canonicalUri: string
  /** 资源所属的顶层 host。 */
  host: ResourceHost
  /** host 下不带开头斜杠的逻辑路径。 */
  path: string
}

/** 通过集合把运行时字符串校验收敛为固定 host 检查。 */
const reservedResourceHosts = new Set<ResourceHost>(['home', 'system', 'vendor', 'state', 'temp'])

/**
 * 根据插件 ID 生成插件系统资源路径。
 *
 * URL 构造器负责相对路径解析，额外检查则阻止跳出插件自己的路径前缀，
 * 使插件不能通过 `..` 或绝对路径访问其他插件资源。
 */
export function createPluginResourcePath(pluginId: string, relativePath: string): string {
  assertPluginId(pluginId)

  const base = createResourceUrl('system', `plugins/${pluginId}/`)
  let url: URL
  try {
    url = new URL(relativePath, base)
  } catch (error) {
    throw new Error(`插件资源相对路径格式非法：${relativePath}`, { cause: error })
  }

  if (
    url.protocol !== 'lw:' ||
    url.host !== 'system' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.pathname === base.pathname ||
    !url.pathname.startsWith(base.pathname)
  ) {
    throw new Error(`插件资源相对路径格式非法：${relativePath}`)
  }

  return url.href
}

/** 使用原生 URL 规则创建指定 host 下的资源 URI。 */
export function createHostedResourceUri(host: ResourceHost, path: string): string {
  return createResourceUrl(host, path).href
}

/** 将 `lw://` URI 解析为资源地址；输入不符合资源地址契约时返回 null。 */
export function parseResourceUri(value: string): ResourceAddress | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }

  const host = url.host as ResourceHost
  if (url.protocol !== 'lw:' || !reservedResourceHosts.has(host)) return null

  // ResourceAddress 只表达 host 和 path；query/hash 不属于资源身份，避免同一资源出现多个 URI。
  if (url.search !== '' || url.hash !== '') return null

  let path: string
  try {
    path = decodeURI(url.pathname.slice(1))
  } catch {
    return null
  }
  return { canonicalUri: createHostedResourceUri(host, path), host, path }
}

/** 解析 URI 并返回逻辑路径，可选地要求命中特定 host。 */
export function getResourcePath(value: string, expectedHost?: ResourceHost): string | null {
  const address = parseResourceUri(value)
  if (!address || (expectedHost && address.host !== expectedHost)) return null
  return address.path
}

/** 判断字符串是否为有效资源 URI，可选地要求命中特定 host。 */
export function isResourceUri(value: string, expectedHost?: ResourceHost): boolean {
  const address = parseResourceUri(value)
  return address !== null && (expectedHost === undefined || address.host === expectedHost)
}

/**
 * 创建 URL 对象作为唯一的地址规范化入口。
 *
 * 这里不手写 slash、编码或 `..` 规则，统一交给浏览器原生 URL 实现。
 */
function createResourceUrl(host: ResourceHost, path: string): URL {
  if (!reservedResourceHosts.has(host)) throw new Error(`资源 host 非法：${host}`)

  const url = new URL(`${resourceUriPrefix}${host}/`)
  url.pathname = `/${path}`
  return url
}
