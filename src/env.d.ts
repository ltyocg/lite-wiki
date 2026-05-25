declare module '*.css' {
  const stylesheet: CSSStyleSheet
  export default stylesheet
}

declare module '$:/*.css' {
  const stylesheet: CSSStyleSheet
  export default stylesheet
}

declare global {
  var __liteWikiRefreshAdoptedStyleSheet: ((stylesheet: CSSStyleSheet) => void) | undefined
}

declare module 'escape-html' {
  export default function escapeHtml(value: string): string
}
