type CSSModuleClasses = { readonly [key: string]: string }

declare module '*.module.css' {
  const classes: CSSModuleClasses
  export default classes
}

declare module '*.css' {
  const stylesheet: CSSStyleSheet
  export default stylesheet
}

declare module '*.svg' {
  const source: string
  export default source
}
