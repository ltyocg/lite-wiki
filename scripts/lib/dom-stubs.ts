/** jsdom 缺少可写的 document.adoptedStyleSheets；提供桩使样式表挂载状态可被断言。 */
export function installAdoptedStyleSheetsStub(document: Document): void {
  const adoptedStyleSheets: CSSStyleSheet[] = []
  Object.defineProperty(document, 'adoptedStyleSheets', {
    configurable: true,
    get: () => adoptedStyleSheets,
    set: (sheets: readonly CSSStyleSheet[]) => {
      adoptedStyleSheets.length = 0
      adoptedStyleSheets.push(...sheets)
    }
  })
}
