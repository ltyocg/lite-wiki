import LiteWiki from '#lite-wiki/runtime'

const tailwindBrowserBundlePath = '$:/vendor/tailwind-browser.js.txt'
const tailwindRuntimeCssPath = '$:/styles/tailwind.css'
const tailwindSourceStyleType = 'text/tailwindcss'
const tailwindMarkerAttribute = 'data-lite-wiki-tailwind'

let cachedBrowserBundle: string | null | undefined
let cachedTailwindCss: string | null | undefined

export function ensureTailwindRuntime(targetDocument: Document = document) {
  const tailwindCss = getTailwindRuntimeCss()
  if (tailwindCss) {
    let sourceStyle = findTaggedElement(targetDocument, 'style', 'source')
    if (!(sourceStyle instanceof HTMLStyleElement)) {
      sourceStyle = targetDocument.createElement('style')
      sourceStyle.type = tailwindSourceStyleType
      sourceStyle.setAttribute(tailwindMarkerAttribute, 'source')
      getDocumentHead(targetDocument).append(sourceStyle)
    }

    if (sourceStyle.type !== tailwindSourceStyleType) {
      sourceStyle.type = tailwindSourceStyleType
    }

    if (sourceStyle.textContent !== tailwindCss) {
      sourceStyle.textContent = tailwindCss
    }
  }

  const browserBundle = getTailwindBrowserBundle()
  if (!browserBundle) {
    return
  }

  if (findTaggedElement(targetDocument, 'script', 'browser')) {
    return
  }

  const runtimeScript = targetDocument.createElement('script')
  runtimeScript.setAttribute(tailwindMarkerAttribute, 'browser')
  runtimeScript.textContent = browserBundle
  getDocumentHead(targetDocument).append(runtimeScript)
}

export function buildTailwindRuntimeHeadMarkup(): string {
  const parts: string[] = []
  const tailwindCss = getTailwindRuntimeCss()
  if (tailwindCss) {
    parts.push(
      `<style ${tailwindMarkerAttribute}="source" type="${tailwindSourceStyleType}">`
      + `${escapeStyleText(tailwindCss)}`
      + '</style>',
    )
  }

  const browserBundle = getTailwindBrowserBundle()
  if (browserBundle) {
    parts.push(
      `<script ${tailwindMarkerAttribute}="browser">`
      + `${escapeScriptText(browserBundle)}`
      + '</script>',
    )
  }

  return parts.join('\n    ')
}

function getTailwindBrowserBundle(): string | null {
  if (cachedBrowserBundle !== undefined) {
    return cachedBrowserBundle
  }

  cachedBrowserBundle = readRuntimeText(tailwindBrowserBundlePath)
  return cachedBrowserBundle
}

function getTailwindRuntimeCss(): string | null {
  if (cachedTailwindCss !== undefined) {
    return cachedTailwindCss
  }

  cachedTailwindCss = readRuntimeText(tailwindRuntimeCssPath)
  return cachedTailwindCss
}

function readRuntimeText(componentPath: string): string | null {
  const text = LiteWiki.getText(componentPath)
  return typeof text === 'string' && text.trim() !== '' ? text : null
}

function findTaggedElement<K extends keyof HTMLElementTagNameMap>(
  targetDocument: Document,
  tagName: K,
  marker: string,
): HTMLElementTagNameMap[K] | null {
  return targetDocument.querySelector(
    `${tagName}[${tailwindMarkerAttribute}="${marker}"]`,
  ) as HTMLElementTagNameMap[K] | null
}

function getDocumentHead(targetDocument: Document): HTMLHeadElement {
  if (targetDocument.head) {
    return targetDocument.head
  }

  const head = targetDocument.createElement('head')
  targetDocument.documentElement.prepend(head)
  return head
}

function escapeScriptText(source: string): string {
  return source.replace(/<\/script/gi, '<\\/script')
}

function escapeStyleText(source: string): string {
  return source.replace(/<\/style/gi, '<\\/style')
}
