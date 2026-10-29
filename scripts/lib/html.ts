import {
  bootstrapMarkerName,
  liteWikiDataAttribute,
  resourceListNoscriptName,
  resourceSnapshotStoreName,
  type StoreItem,
} from '@lite-wiki/core'

export function buildHtml(items: readonly StoreItem[], bootScript: string, title = 'LiteWiki MVP'): string {
  const serializedItems = serializeStoreItems(items)
  const resourceIdList = serializeResourceIdList(items)
  const inlinedBootScript = bootScript.trim()

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="light dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
</head>
<body>
  <script ${liteWikiDataAttribute}="${resourceSnapshotStoreName}" type="application/json">${serializedItems}</script>
  <script ${liteWikiDataAttribute}="${bootstrapMarkerName}" type="module">${inlinedBootScript}</script>
  <noscript ${liteWikiDataAttribute}="${resourceListNoscriptName}">${resourceIdList}</noscript>
</body>
</html>
`
}

function serializeStoreItems(items: readonly StoreItem[]): string {
  // Build Host 直接把 JSON 放进 script 文本节点，必须避免资源内容中的 </script> 提前闭合节点。
  return JSON.stringify(items).replace(/</g, '\\u003C')
}

// 构建脚本运行在 Node 中，没有 document；运行时侧的同名结构由 core 的 createResourceIdList 用 DOM API 生成。
function serializeResourceIdList(items: readonly StoreItem[]): string {
  const listItems = items.map((item) => `  <li>${escapeHtml(item.id)}</li>`).join('\n')
  return `<ul>\n${listItems}\n</ul>`
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      "'": '&#39;',
      '"': '&quot;',
      '<': '&lt;',
      '>': '&gt;'
    }
    return entities[character] ?? character
  })
}
