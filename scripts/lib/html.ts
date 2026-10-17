import type { ResourceSeedPackage } from '@lite-wiki/core/build'
import { resourceSeedStoreName } from '@lite-wiki/core/build'

export function buildHtml(
  resourceSeed: ResourceSeedPackage,
  bootScript: string,
  title = 'LiteWiki MVP',
): string {
  const serializedResourceSeed = JSON.stringify(resourceSeed).replace(/</g, '\\u003C')
  const inlinedBootScript = bootScript.trim()

  return `<!DOCTYPE html>
<html lang="zh" data-theme="light dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
</head>
<body>
  <script data-lite-wiki-store="${resourceSeedStoreName}" type="application/json">${serializedResourceSeed}</script>
  <script data-lite-wiki-bootstrap type="module">${inlinedBootScript}</script>
</body>
</html>
`
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      "'": '&#39;',
      '"': '&quot;',
      '<': '&lt;',
      '>': '&gt;',
    }
    return entities[character] ?? character
  })
}
