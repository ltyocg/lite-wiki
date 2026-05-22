const layeredStyleSheetRegistry = new WeakMap<CSSStyleSheet, Map<string, CSSStyleSheet>>()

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
    return cachedStyleSheet
  }

  const cssText = Array.from(styleSheet.cssRules, (rule) => {
    if (rule.type === CSSRule.IMPORT_RULE) {
      throw new Error(`Cannot adopt a stylesheet with @import rules into layer "${normalizedLayer}".`)
    }

    return rule.cssText
  }).join('\n')

  const layeredStyleSheet = new CSSStyleSheet()
  layeredStyleSheet.replaceSync(`@layer ${normalizedLayer} {\n${cssText}\n}`)
  layerRegistry.set(normalizedLayer, layeredStyleSheet)

  return layeredStyleSheet
}
