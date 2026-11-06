/**
 * `liteWiki.contentTypes` 声明的内容类型 = 一个已注册的 contentType + handler worker 模块；
 * 纯数据，可随编译请求 postMessage 进 worker。名称由插件在 package.json 声明，
 * 构建期随 PluginManifest 进入插件 Bundle（Core 只做结构校验），
 * 应用组装构建校验命名 pattern 与跨插件重名，Preview 每次编译时从插件 manifest 收集。
 */

/** contentType 使用 MIME 形态（`type/subtype`），小写字母与有限符号，保证可读且不含路径分隔符。 */
export const previewContentTypePattern = /^[a-z]+\/[a-z0-9.+-]+$/

/** 校验内容类型声明（构建期与 postMessage 边界的防御性检查）；非法即编程错误，直接抛错。 */
export function assertPreviewContentTypes(entries: readonly { contentType: string }[]): void {
  const seen = new Set<string>()
  for (const entry of entries) {
    if (typeof entry.contentType !== 'string' || !previewContentTypePattern.test(entry.contentType)) {
      throw new Error(`Invalid preview content type: ${String(entry?.contentType)}`)
    }
    if (seen.has(entry.contentType)) throw new Error(`Duplicate preview content type: ${entry.contentType}`)
    seen.add(entry.contentType)
  }
}
