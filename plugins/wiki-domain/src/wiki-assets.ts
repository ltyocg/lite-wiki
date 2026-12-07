/** Wiki 内容允许携带的图片资产；扩展名到 MIME 的映射是构建端和服务端共用的唯一权威清单。 */
export const wikiAssetContentTypeByExtension = new Map<string, string>([
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp']
])

const wikiAssetContentTypes = new Set(wikiAssetContentTypeByExtension.values())

export function isWikiAssetContentType(mimeType: string): boolean {
  return wikiAssetContentTypes.has(mimeType)
}
