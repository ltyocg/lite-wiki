export function addAdoptStyleSheet(styleSheet: CSSStyleSheet) {
  if (document.adoptedStyleSheets.includes(styleSheet)) return
  document.adoptedStyleSheets.push(styleSheet)
}
