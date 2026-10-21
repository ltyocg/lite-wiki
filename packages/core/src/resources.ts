import { assertPluginId } from './plugin-host.ts'

/** 资源的规范化身份；它是一个不透明字符串，`/` 不自动表示目录。 */
export type ResourceId = string

/** 资源内容的统一表示；文本资源保留字符串，二进制资源保留字节。 */
export type ResourceContent =
  | {
      /** 文本内容使用 MIME 类型描述编码和语义。 */
      kind: 'text'
      mimeType: string
      text: string
    }
  | {
      /** 二进制内容由调用方负责保证字节数组的语义。 */
      kind: 'binary'
      mimeType: string
      bytes: Uint8Array
    }

/** 资源的可扩展字段；领域插件可以在其中保存自己的元数据。 */
export interface ResourceFields {
  readonly [key: string]: unknown
}
/** 资源的来源；来源不决定 Store 层级或是否可覆盖。 */
export type ResourceOrigin =
  | { kind: 'core'; id: string }
  | { kind: 'plugin'; id: string; version: string }
  | { kind: 'dependency'; specifier: string; version?: string }
  | { kind: 'bundled'; id: string }
  | { kind: 'user' }
  | { kind: 'runtime'; id: string }

/** 资源所在的覆盖层，同时决定 bundled/document/ephemeral effective view 的优先级。 */
export type ResourceLayer = 'bundled' | 'document' | 'ephemeral'

/** Resource Store 中保存的完整资源记录。 */
export interface ResourceRecord {
  /** 资源的规范化身份。 */
  id: ResourceId
  /** 资源的实际内容。 */
  content: ResourceContent
  /** 资源的领域字段。 */
  fields: ResourceFields
  /** 资源的来源。 */
  origin: ResourceOrigin
  /** 资源所在的覆盖层。 */
  layer: ResourceLayer
  /** 资源首次创建时间。 */
  createdAt?: string
  /** 资源最近一次更新的时间。 */
  updatedAt?: string
}

/** 生成插件框架资源的保留 ResourceId。 */
export function createPluginResourcePath(pluginId: string, relativePath: string): string {
  assertPluginId(pluginId)

  const normalizedPath = relativePath.replaceAll('\\', '/').replace(/^\/+/, '')
  if (normalizedPath === '' || normalizedPath.includes('?') || normalizedPath.includes('#')) {
    throw new Error(`插件资源相对路径格式非法：${relativePath}`)
  }

  const segments: string[] = []
  for (const segment of normalizedPath.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0) throw new Error(`插件资源相对路径格式非法：${relativePath}`)
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  if (segments.length === 0) throw new Error(`插件资源相对路径格式非法：${relativePath}`)

  return `$:/plugins/${pluginId}/${segments.join('/')}`
}
