import { assertPluginId } from '../plugin-types.ts'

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
