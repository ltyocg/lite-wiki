declare module '*.css' {
  const stylesheet: CSSStyleSheet
  export default stylesheet
}

declare module '$:/*.css' {
  const stylesheet: CSSStyleSheet
  export default stylesheet
}

declare module '#lite-wiki/tailwind-assets' {
  export const tailwindRuntimeCss: string
  export const tailwindStylesheets: Record<string, string>
  export const tailwindIframeRuntime: string
}

declare module 'escape-html' {
  export default function escapeHtml(value: string): string
}
