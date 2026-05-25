declare module '*.css' {
  const stylesheet: CSSStyleSheet
  export default stylesheet
}

declare module '$:/*.css' {
  const stylesheet: CSSStyleSheet
  export default stylesheet
}

