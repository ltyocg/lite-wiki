declare module '*.css' {
  const stylesheet: CSSStyleSheet
  export default stylesheet
}

declare module '$:/*.css' {
  const stylesheet: CSSStyleSheet
  export default stylesheet
}

declare module 'escape-html' {
  export default function escapeHtml(value: string): string
}
