import type {LiteWikiComponent, LiteWikiDependencyStore} from './types.ts'

export function buildHtml(
  components: LiteWikiComponent[],
  dependencyStore: LiteWikiDependencyStore,
  bootScript: string,
  title = 'LiteWiki MVP',
): string {
  const serializedComponents = JSON.stringify(components).replace(/</g, '\\u003C')
  const serializedDependencies = JSON.stringify(dependencyStore).replace(/</g, '\\u003C')
  const inlinedBootScript = bootScript.trim()

  return `<!DOCTYPE html>
<html lang="zh" data-theme="light dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
</head>
<body>
  <script class="lite-wiki:components-store" type="application/json">${serializedComponents}</script>
  <script class="lite-wiki:dependencies-store" type="application/json">${serializedDependencies}</script>
  <script class="lite-wiki:bootstrap" type="module">${inlinedBootScript}</script>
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
