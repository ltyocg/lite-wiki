import type {LiteWikiComponent, LiteWikiImportAliases} from './types.ts'

export function buildHtml(
  components: LiteWikiComponent[],
  bootScript: string,
  importAliases: LiteWikiImportAliases,
): string {
  const serializedComponents = JSON.stringify(components).replace(/</g, '\\u003C')
  const serializedImportAliases = JSON.stringify(importAliases).replace(/</g, '\\u003C')
  const inlinedBootScript = bootScript.trim()

  return `<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>LiteWiki MVP</title>
</head>
<body>
  <script class="lite-wiki-components-store" type="application/json">${serializedComponents}</script>
  <script class="lite-wiki-import-aliases" type="application/json">${serializedImportAliases}</script>
  <script type="module">${inlinedBootScript}</script>
</body>
</html>
`
}
