export function adoptStyleSheet(styleSheet: CSSStyleSheet) {
  adoptStyleSheets([styleSheet])
}

export function adoptStyleSheets(styleSheets: CSSStyleSheet[]) {
  if (typeof document === 'undefined') {
    return
  }

  document.adoptedStyleSheets = styleSheets.reduce((currentStyleSheets, styleSheet) => (
    currentStyleSheets.includes(styleSheet)
      ? currentStyleSheets
      : [...currentStyleSheets, styleSheet]
  ), document.adoptedStyleSheets)
}
