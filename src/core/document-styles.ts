import LiteWiki from '#lite-wiki/runtime'
import appStylesheet from '$:/styles/app.css' with {type: 'css'}

const appStylesPath = '$:/styles/app.css'
const styleMarkerAttribute = 'data-lite-wiki-style'
const globalStyleRefresh = globalThis as typeof globalThis & {
  __liteWikiRefreshAdoptedStyleSheet?: (stylesheet: CSSStyleSheet) => void
}

export function ensureDocumentStyles(targetDocument: Document = document) {
  const canAdoptStyleSheet = typeof CSSStyleSheet !== 'undefined'
    && 'replaceSync' in CSSStyleSheet.prototype
    && Array.isArray(targetDocument.adoptedStyleSheets)

  if (canAdoptStyleSheet) {
    if (!targetDocument.adoptedStyleSheets.includes(appStylesheet)) {
      targetDocument.adoptedStyleSheets = [...targetDocument.adoptedStyleSheets, appStylesheet]
    }

    globalStyleRefresh.__liteWikiRefreshAdoptedStyleSheet ??= (stylesheet: CSSStyleSheet) => {
      if (!document.adoptedStyleSheets.includes(stylesheet)) {
        return
      }

      document.adoptedStyleSheets = [...document.adoptedStyleSheets]
    }

    return
  }

  const cssText = getDocumentStylesText()
  let styleElement = targetDocument.querySelector(`style[${styleMarkerAttribute}="app"]`)
  if (!(styleElement instanceof HTMLStyleElement)) {
    styleElement = targetDocument.createElement('style')
    styleElement.setAttribute(styleMarkerAttribute, 'app')
    getDocumentHead(targetDocument).append(styleElement)
  }

  if (styleElement.textContent !== cssText) {
    styleElement.textContent = cssText
  }
}

export function getDocumentStylesText(): string {
  return LiteWiki.getText(appStylesPath) ?? ''
}

function getDocumentHead(targetDocument: Document): HTMLHeadElement {
  if (targetDocument.head) {
    return targetDocument.head
  }

  const head = targetDocument.createElement('head')
  targetDocument.documentElement.prepend(head)
  return head
}
