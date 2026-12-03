/** 同一文档只挂载一次样式表，由首次挂载的信号负责移除。 */
export function adoptStyleSheet(targetDocument: Document, stylesheet: CSSStyleSheet, signal: AbortSignal): void {
  if (signal.aborted) return
  const sheets = targetDocument.adoptedStyleSheets
  if (sheets.includes(stylesheet)) return
  sheets.push(stylesheet)
  signal.addEventListener(
    'abort',
    () => {
      const current = targetDocument.adoptedStyleSheets
      const index = current.indexOf(stylesheet)
      if (index >= 0) current.splice(index, 1)
    },
    { once: true }
  )
}
