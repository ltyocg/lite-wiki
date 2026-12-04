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

/** jsdom 没有实现原生模态框的顶层机制；测试只需要观察 open 状态。 */
export function installDialogStub(document: Document): void {
  const dialog = document.defaultView?.HTMLDialogElement
  if (!dialog) return
  Object.defineProperty(dialog.prototype, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true
    }
  })
}

/** jsdom 不实现 Popover；记录挂载后请求进入顶层的元素。 */
export function installPopoverStub(document: Document): WeakSet<HTMLElement> {
  const shown = new WeakSet<HTMLElement>()
  const element = document.defaultView?.HTMLElement
  if (!element) return shown
  Object.defineProperty(element.prototype, 'showPopover', {
    configurable: true,
    value(this: HTMLElement) {
      if (!this.isConnected || !this.hasAttribute('popover'))
        throw new Error('Cannot show a detached or non-popover element.')
      shown.add(this)
    }
  })
  return shown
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
