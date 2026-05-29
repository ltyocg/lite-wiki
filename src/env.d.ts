declare module '*.module.css' {
  const classes: Record<string, string>
  export default classes
}

declare module '$:/*.module.css' {
  const classes: Record<string, string>
  export default classes
}

declare module '*.css' {
  const stylesheet: CSSStyleSheet
  export default stylesheet
}

declare module '$:/*.css' {
  const stylesheet: CSSStyleSheet
  export default stylesheet
}

