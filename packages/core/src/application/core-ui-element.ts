interface CoreUIElement extends HTMLElement {
  connect?: () => () => void
}

export function createCoreUIElement(targetDocument: Document, tag: `lw-${string}`) {
  const view = targetDocument.defaultView
  if (!view) throw new Error('Core UI requires a document with a window.')
  const { customElements, HTMLElement } = view
  if (!customElements.get(tag)) {
    // 注册表随窗口保留；只注册生命周期外壳，热更新后由调用方为新实例提供视图与连接逻辑。
    customElements.define(
      tag,
      class extends HTMLElement implements CoreUIElement {
        connect?: () => () => void
        #disconnect?: () => void

        connectedCallback() {
          this.#disconnect = this.connect?.()
        }

        disconnectedCallback() {
          this.#disconnect?.()
          this.#disconnect = undefined
        }
      }
    )
  }
  const element = targetDocument.createElement(tag) as CoreUIElement
  return { element, shadow: element.attachShadow({ mode: 'open' }) }
}
