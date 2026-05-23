const layeredStyleSheetRegistry = new WeakMap<CSSStyleSheet, Map<string, CSSStyleSheet>>()
const styleRegistryGlobal = globalThis as typeof globalThis & {
  __liteWikiRefreshAdoptedStyleSheet?: (styleSheet: CSSStyleSheet) => void
}

styleRegistryGlobal.__liteWikiRefreshAdoptedStyleSheet = refreshAdoptedStyleSheet

export function adoptStyleSheet(styleSheet: CSSStyleSheet, layer?: string) {
  adoptStyleSheets([styleSheet], layer)
}

export function adoptStyleSheets(styleSheets: CSSStyleSheet[], layer?: string) {
  if (typeof document === 'undefined') {
    return
  }

  const nextStyleSheets = styleSheets.map((styleSheet) => createAdoptedStyleSheet(styleSheet, layer))

  document.adoptedStyleSheets = nextStyleSheets.reduce((currentStyleSheets, styleSheet) => (
    currentStyleSheets.includes(styleSheet)
      ? currentStyleSheets
      : [...currentStyleSheets, styleSheet]
  ), document.adoptedStyleSheets)
}

function createAdoptedStyleSheet(styleSheet: CSSStyleSheet, layer?: string) {
  const normalizedLayer = layer?.trim()

  if (!normalizedLayer) {
    return styleSheet
  }

  let layerRegistry = layeredStyleSheetRegistry.get(styleSheet)
  if (!layerRegistry) {
    layerRegistry = new Map()
    layeredStyleSheetRegistry.set(styleSheet, layerRegistry)
  }

  const cachedStyleSheet = layerRegistry.get(normalizedLayer)
  if (cachedStyleSheet) {
    syncLayeredStyleSheet(styleSheet, cachedStyleSheet, normalizedLayer)
    return cachedStyleSheet
  }

  const layeredStyleSheet = new CSSStyleSheet()
  syncLayeredStyleSheet(styleSheet, layeredStyleSheet, normalizedLayer)
  layerRegistry.set(normalizedLayer, layeredStyleSheet)

  return layeredStyleSheet
}

export function refreshAdoptedStyleSheet(styleSheet: CSSStyleSheet) {
  const layerRegistry = layeredStyleSheetRegistry.get(styleSheet)
  if (!layerRegistry) {
    return
  }

  for (const [layer, layeredStyleSheet] of layerRegistry) {
    syncLayeredStyleSheet(styleSheet, layeredStyleSheet, layer)
  }
}

function syncLayeredStyleSheet(
  sourceStyleSheet: CSSStyleSheet,
  layeredStyleSheet: CSSStyleSheet,
  layer: string,
) {
  layeredStyleSheet.replaceSync(`@layer ${layer} {\n${readStyleSheetCssText(sourceStyleSheet, layer)}\n}`)
}

function readStyleSheetCssText(styleSheet: CSSStyleSheet, layer: string) {
  return Array.from(styleSheet.cssRules, (rule) => {
    if (rule.type === CSSRule.IMPORT_RULE) {
      throw new Error(`Cannot adopt a stylesheet with @import rules into layer "${layer}".`)
    }

    return rule.cssText
  }).join('\n')
}
