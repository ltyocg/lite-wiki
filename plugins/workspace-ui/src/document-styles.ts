import { defineSharedObjectKey, getGlobalSharedObjectRegistry } from '@lite-wiki/runtime'

const styleMarkerAttribute = 'data-lite-wiki-style'
const globalStyleRefreshKey = defineSharedObjectKey<(stylesheet: CSSStyleSheet) => void>(
  'lite-wiki.workspace-ui.refresh-adopted-style-sheet',
)

export function ensureDocumentStyles(targetDocument: Document = document) {
  const canAdoptStyleSheet =
    'replaceSync' in CSSStyleSheet.prototype && Array.isArray(targetDocument.adoptedStyleSheets)

  if (canAdoptStyleSheet) {
    const sharedObjects = getGlobalSharedObjectRegistry()
    if (!sharedObjects.has(globalStyleRefreshKey)) {
      sharedObjects.set(globalStyleRefreshKey, (stylesheet: CSSStyleSheet) => {
        if (!targetDocument.adoptedStyleSheets.includes(stylesheet)) return
        targetDocument.adoptedStyleSheets = [...targetDocument.adoptedStyleSheets]
      })
    }
    return
  }
  let styleElement = targetDocument.querySelector<HTMLStyleElement>(`style[${styleMarkerAttribute}="app"]`)
  if (!(styleElement instanceof HTMLStyleElement)) {
    styleElement = targetDocument.createElement('style')
    styleElement.dataset.liteWikiStyle = 'app'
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
