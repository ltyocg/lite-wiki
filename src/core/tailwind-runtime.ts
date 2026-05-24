import LiteWiki from '#lite-wiki/runtime'
import {compile} from 'tailwindcss'

const tailwindRuntimeCssPath = '$:/styles/tailwind.css'
const tailwindSourceStyleType = 'text/tailwindcss'
const tailwindMarkerAttribute = 'data-lite-wiki-tailwind'

const stylesheetMapping: Record<string, string> = {
  'tailwindcss': '$:/vendor/tailwindcss/index.css',
  'tailwindcss/preflight': '$:/vendor/tailwindcss/preflight.css',
  'tailwindcss/theme': '$:/vendor/tailwindcss/theme.css',
  'tailwindcss/utilities': '$:/vendor/tailwindcss/utilities.css',
}

let cachedTailwindCss: string | null | undefined

export function getTailwindRuntimeCss(): string | null {
  if (cachedTailwindCss !== undefined) {
    return cachedTailwindCss
  }

  const text = LiteWiki.getText(tailwindRuntimeCssPath)
  cachedTailwindCss = typeof text === 'string' && text.trim() !== '' ? text : null
  return cachedTailwindCss
}

export async function ensureTailwindRuntime(targetDocument: Document = document) {
  const tailwindCss = getTailwindRuntimeCss()
  if (!tailwindCss) return

  const sourceStyle = ensureSourceStyle(targetDocument, tailwindCss)

  const compiler = await compile(tailwindCss, {
    base: '/',
    loadStylesheet(id: string) {
      const componentPath = stylesheetMapping[id]
      if (componentPath) {
        const content = LiteWiki.getText(componentPath)
        if (content) return Promise.resolve({base: '/', content, path: id})
      }
      throw new Error(`The browser build does not support @import for "${id}".`)
    },
    loadModule() {
      throw new Error('The browser build does not support plugins or config files.')
    },
  })

  const outputStyle = targetDocument.createElement('style')

  const seenClasses = new Set<string>()
  let lastCss = ''

  function build(incremental: boolean) {
    const candidates: string[] = []

    for (const element of targetDocument.querySelectorAll('[class]')) {
      for (const className of element.classList) {
        candidates.push(className)
      }
    }

    const newCandidates = candidates.filter(c => !seenClasses.has(c))
    if (incremental && newCandidates.length === 0) return

    for (const c of newCandidates) seenClasses.add(c)

    const css = compiler.build(Array.from(seenClasses))
    if (css === lastCss) return
    lastCss = css
    outputStyle.textContent = css
  }

  outputStyle.setAttribute(tailwindMarkerAttribute, 'output')

  sourceStyle.parentNode?.insertBefore(outputStyle, sourceStyle.nextSibling)

  const documentObserver = new MutationObserver((mutations) => {
    let incremental = true

    for (const mutation of mutations) {
      if (mutation.type === 'childList') {
        for (const node of mutation.addedNodes) {
          if (node instanceof Element && node.tagName === 'STYLE' && node.getAttribute('type') === tailwindSourceStyleType) {
            incremental = false
            break
          }
          if (node instanceof Element) {
            incremental = true
          }
        }
      } else if (mutation.type === 'attributes' && mutation.attributeName === 'class') {
        incremental = true
      }
    }

    if (incremental) {
      build(true)
    }
  })

  documentObserver.observe(targetDocument.documentElement, {
    attributes: true,
    attributeFilter: ['class'],
    childList: true,
    subtree: true,
  })

  const sourceStyleObserver = new MutationObserver(() => {
    build(false)
  })

  sourceStyleObserver.observe(sourceStyle, {
    characterData: true,
    childList: true,
  })

  build(false)
}

export function buildTailwindRuntimeHeadMarkup(): string {
  const parts: string[] = []
  const tailwindCss = getTailwindRuntimeCss()
  if (tailwindCss) {
    parts.push(
      `<style ${tailwindMarkerAttribute}="source" type="${tailwindSourceStyleType}">${escapeStyleText(tailwindCss)}</style>`,
    )
  }

  const iframeRuntime = getIframeRuntime()
  if (iframeRuntime) {
    parts.push(
      `<script ${tailwindMarkerAttribute}="browser">${escapeScriptText(iframeRuntime)}</script>`,
    )
  }

  return parts.join('\n    ')
}

let cachedIframeRuntime: string | null | undefined

function getIframeRuntime(): string | null {
  if (cachedIframeRuntime !== undefined) {
    return cachedIframeRuntime
  }

  const text = LiteWiki.getText('$:/vendor/tailwind-iframe-runtime.js.txt')
  cachedIframeRuntime = typeof text === 'string' && text.trim() !== '' ? text : null
  return cachedIframeRuntime
}

function escapeScriptText(source: string): string {
  return source.replace(/<\/script/gi, '<\\/script')
}

function ensureSourceStyle(targetDocument: Document, css: string): HTMLStyleElement {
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

  if (sourceStyle.textContent !== css) {
    sourceStyle.textContent = css
  }

  return sourceStyle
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

function escapeStyleText(source: string): string {
  return source.replace(/<\/style/gi, '<\\/style')
}
