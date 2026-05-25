import {compile} from 'tailwindcss'

declare const __LITE_WIKI_TAILWIND_STYLESHEETS__: Record<string, string>

const tailwindStylesheets = __LITE_WIKI_TAILWIND_STYLESHEETS__
const tailwindSourceStyleType = 'text/tailwindcss'
const tailwindMarkerAttribute = 'data-lite-wiki-tailwind'
const outputStyle = document.createElement('style')

let compiler: Awaited<ReturnType<typeof compile>> | null = null
const knownClasses = new Set<string>()
let lastCss = ''
let buildQueue = Promise.resolve()

outputStyle.setAttribute(tailwindMarkerAttribute, 'output')

async function recreateCompiler() {
  const sourceStyles = document.querySelectorAll<HTMLStyleElement>(
    `style[${tailwindMarkerAttribute}="source"][type="${tailwindSourceStyleType}"]`,
  )

  let css = ''
  for (const sourceStyle of sourceStyles) {
    observeSourceStyle(sourceStyle)
    css += sourceStyle.textContent ?? ''
    css += '\n'
  }

  if (!css.includes('@import')) {
    css = `@import "tailwindcss";${css}`
  }

  if (compiler && css === lastCss) {
    return
  }

  lastCss = css
  compiler = await compile(css, {
    base: '/',
    loadStylesheet(id: string) {
      const content = tailwindStylesheets[id]
      if (content) {
        return Promise.resolve({base: '/', content, path: id})
      }

      throw new Error(`The browser build does not support @import for "${id}".`)
    },
    loadModule() {
      throw new Error('The browser build does not support plugins or config files.')
    },
  })
  knownClasses.clear()
  outputStyle.textContent = ''
}

async function build(kind: 'full' | 'incremental') {
  if (kind === 'full' || !compiler) {
    await recreateCompiler()
  }

  if (!compiler) {
    return
  }

  const newClasses = new Set<string>()

  for (const element of document.querySelectorAll('[class]')) {
    for (const className of element.classList) {
      if (knownClasses.has(className)) {
        continue
      }

      knownClasses.add(className)
      newClasses.add(className)
    }
  }

  if (newClasses.size === 0 && kind === 'incremental') {
    return
  }

  outputStyle.textContent = compiler.build(Array.from(newClasses))
}

function scheduleBuild(kind: 'full' | 'incremental') {
  buildQueue = buildQueue.then(() => build(kind)).catch((error: unknown) => {
    console.error(error)
  })
}

const sourceStyleObserver = new MutationObserver(() => {
  scheduleBuild('full')
})

function observeSourceStyle(sourceStyle: HTMLStyleElement) {
  sourceStyleObserver.observe(sourceStyle, {
    attributes: true,
    attributeFilter: ['type'],
    characterData: true,
    subtree: true,
    childList: true,
  })
}

new MutationObserver((mutations) => {
  let fullRebuild = false
  let incrementalRebuild = false

  for (const mutation of mutations) {
    for (const node of mutation.addedNodes) {
      if (!(node instanceof Element)) {
        continue
      }

      if (
        node.tagName === 'STYLE'
        && node.getAttribute(tailwindMarkerAttribute) === 'source'
        && node.getAttribute('type') === tailwindSourceStyleType
      ) {
        observeSourceStyle(node as HTMLStyleElement)
        fullRebuild = true
        continue
      }

      if (node !== outputStyle) {
        incrementalRebuild = true
      }
    }

    if (mutation.type === 'attributes' && mutation.attributeName === 'class') {
      incrementalRebuild = true
    }
  }

  if (fullRebuild) {
    scheduleBuild('full')
    return
  }

  if (incrementalRebuild) {
    scheduleBuild('incremental')
  }
}).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['class'],
  childList: true,
  subtree: true,
})

scheduleBuild('full')
document.head.append(outputStyle)
