import { applicationResourcesStoreName, applicationStateStoreName, modulePackStoreName } from '@lite-wiki/core/build'
import type { LiteWikiApplicationResources, LiteWikiApplicationState, LiteWikiModulePack } from './types.ts'

export function buildHtml(
  applicationResources: LiteWikiApplicationResources,
  applicationState: LiteWikiApplicationState,
  modulePack: LiteWikiModulePack,
  bootScript: string,
  title = 'LiteWiki MVP',
): string {
  const serializedResources = JSON.stringify(applicationResources).replace(/</g, '\\u003C')
  const serializedState = JSON.stringify(applicationState).replace(/</g, '\\u003C')
  const serializedModulePack = JSON.stringify(modulePack).replace(/</g, '\\u003C')
  const inlinedBootScript = bootScript.trim()

  return `<!DOCTYPE html>
<html lang="zh" data-theme="light dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
</head>
<body>
  <script data-lite-wiki-store="${applicationResourcesStoreName}" type="application/json">${serializedResources}</script>
  <script data-lite-wiki-store="${applicationStateStoreName}" type="application/json">${serializedState}</script>
  <script data-lite-wiki-store="${modulePackStoreName}" type="application/json">${serializedModulePack}</script>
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
