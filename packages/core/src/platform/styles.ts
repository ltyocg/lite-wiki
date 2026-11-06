// adoptedStyleSheets 的统一操作集；现行规范允许原地修改数组，项目要求最新浏览器，不做能力回退。

/** 幂等挂载构造样式表；提供 signal 时随其中止移除，已中止的 signal 直接跳过挂载。 */
export function adoptStyleSheet(targetDocument: Document, stylesheet: CSSStyleSheet, signal?: AbortSignal): void {
  if (signal?.aborted) return
  const adoptedStyleSheets = targetDocument.adoptedStyleSheets
  if (!adoptedStyleSheets.includes(stylesheet)) adoptedStyleSheets.push(stylesheet)
  signal?.addEventListener('abort', () => removeAdoptedStyleSheet(targetDocument, stylesheet), { once: true })
}

/** 移除已挂载的构造样式表；未挂载时静默跳过。 */
export function removeAdoptedStyleSheet(targetDocument: Document, stylesheet: CSSStyleSheet): void {
  const index = targetDocument.adoptedStyleSheets.indexOf(stylesheet)
  if (index >= 0) targetDocument.adoptedStyleSheets.splice(index, 1)
}
