declare module 'sucrase/dist/parser/index.js' {
  export function parse(
    source: string,
    jsx: boolean,
    typescript: boolean,
    flow: boolean,
  ): import('@lite-wiki/runtime').RuntimeParsedSource
}
declare module 'sucrase/dist/index.js' {
  export { transform } from 'sucrase'
}
