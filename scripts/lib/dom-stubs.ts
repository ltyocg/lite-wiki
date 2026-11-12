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

/** jsdom 缺少 CSS Typed OM 的 attributeStyleMap；提供最小桩，把 set 写入内联 style，序列化结果与浏览器一致。 */
export function installAttributeStyleMapStub(document: Document): void {
  const elementConstructor = document.defaultView?.Element
  if (!elementConstructor) return
  Object.defineProperty(elementConstructor.prototype, 'attributeStyleMap', {
    configurable: true,
    get(this: Element): StylePropertyMap {
      const style = (this as HTMLElement & { style: CSSStyleDeclaration }).style
      return {
        set(property: string, value: string): void {
          style.setProperty(property, value)
        }
      } as StylePropertyMap
    }
  })
}
