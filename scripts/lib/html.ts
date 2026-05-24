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
  <script>
  (() => {
    const storageKey = 'lite-wiki.color-scheme'
    const storedTheme = window.localStorage.getItem(storageKey)
    document.documentElement.dataset.theme = storedTheme === 'light' || storedTheme === 'dark'
      ? storedTheme
      : 'light dark'
  })()
  </script>
  <style>
  @layer theme, base, components, utilities;
  </style>
  <title>${title}</title>
</head>
<body>
  <script class="lite-wiki:components-store" type="application/json">${serializedComponents}</script>
  <script class="lite-wiki:dependencies-store" type="application/json">${serializedDependencies}</script>
  <script class="lite-wiki:bootstrap" type="module">${inlinedBootScript}</script>
</body>
</html>
`
}
