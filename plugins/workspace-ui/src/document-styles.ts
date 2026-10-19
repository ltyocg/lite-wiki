import { defineSharedObjectKey, getGlobalSharedObjectRegistry } from '@lite-wiki/runtime'

const styleMarkerAttribute = 'data-lite-wiki-style'
const globalStyleRefreshKey = defineSharedObjectKey<(stylesheet: CSSStyleSheet) => void>(
  'lite-wiki.workspace-ui.refresh-adopted-style-sheet',
)

export function ensureDocumentStyles(targetDocument: Document = document) {
  const canAdoptStyleSheet =
    typeof CSSStyleSheet !== 'undefined' &&
    'replaceSync' in CSSStyleSheet.prototype &&
    Array.isArray(targetDocument.adoptedStyleSheets)

  if (canAdoptStyleSheet) {
    const sharedObjects = getGlobalSharedObjectRegistry()
    if (!sharedObjects.has(globalStyleRefreshKey)) {
      sharedObjects.set(globalStyleRefreshKey, (stylesheet: CSSStyleSheet) => {
        if (!document.adoptedStyleSheets.includes(stylesheet)) return
        document.adoptedStyleSheets = [...document.adoptedStyleSheets]
      })
    }
    return
  }
  let styleElement = targetDocument.querySelector(`style[${styleMarkerAttribute}="app"]`)
  if (!(styleElement instanceof HTMLStyleElement)) {
    styleElement = targetDocument.createElement('style')
    styleElement.setAttribute(styleMarkerAttribute, 'app')
    getDocumentHead(targetDocument).append(styleElement)
  }
  styleElement.textContent = ''
}

function getDocumentHead(targetDocument: Document): HTMLHeadElement {
  if (targetDocument.head) return targetDocument.head
  const head = targetDocument.createElement('head')
  targetDocument.documentElement.prepend(head)
  return head
}
