import LiteWiki from '#lite-wiki/runtime'
import {compile} from 'tailwindcss'
import {tailwindBuiltinStylesheets} from '../vendor/tailwind-builtins.ts'

const tailwindCompiledCssPath = '$:/styles/tailwind.css'
const tailwindSourceCssPath = '$:/styles/tailwind.css.txt'
const tailwindMarkerAttribute = 'data-lite-wiki-tailwind'
const tailwindBuiltinBasePath = 'virtual:tailwindcss/'

type DocumentTailwindState = {
  baseStyle: HTMLStyleElement | null
  liveStyle: HTMLStyleElement
  observer: MutationObserver
  rebuildQueued: boolean
}

const documentStates = new WeakMap<Document, DocumentTailwindState>()
let incrementalCompilerPromise: Promise<Awaited<ReturnType<typeof compile>> | null> | null = null
let incrementalCompilerSource: string | null = null

export function ensureTailwindRuntime(targetDocument: Document = document) {
  if (documentStates.has(targetDocument)) {
    return
  }

  const baseStyle = ensureStyleElement(
    targetDocument,
    'base',
    getTailwindCompiledCss(),
    'text/css',
  )
  const liveStyle = ensureStyleElement(targetDocument, 'live', null, 'text/css')
  const observer = new MutationObserver(() => {
    scheduleDocumentRebuild(targetDocument)
  })

  observer.observe(targetDocument.documentElement, {
    attributeFilter: ['class'],
    attributes: true,
    childList: true,
    subtree: true,
  })

  documentStates.set(targetDocument, {
    baseStyle,
    liveStyle,
    observer,
    rebuildQueued: false,
  })

  scheduleDocumentRebuild(targetDocument)
}

export function getTailwindCompiledCss(): string | null {
  return readRuntimeText(tailwindCompiledCssPath)
}

export async function buildTailwindPreviewCss(html: string): Promise<string> {
  const sourceCss = getTailwindSourceCss()
  if (!sourceCss) {
    return getTailwindCompiledCss() ?? ''
  }

  const compiler = await createTailwindCompiler(sourceCss)
  return compiler.build(extractClassCandidatesFromHtml(html))
}

function scheduleDocumentRebuild(targetDocument: Document) {
  const state = documentStates.get(targetDocument)
  if (!state || state.rebuildQueued) {
    return
  }

  state.rebuildQueued = true

  queueMicrotask(() => {
    state.rebuildQueued = false
    void rebuildDocumentStyles(targetDocument)
  })
}

async function rebuildDocumentStyles(targetDocument: Document) {
  const state = documentStates.get(targetDocument)
  if (!state) {
    return
  }

  try {
    const css = await buildIncrementalDocumentCss(targetDocument)
    if (state.liveStyle.textContent !== css) {
      state.liveStyle.textContent = css
    }

    if (css !== '' && state.baseStyle) {
      state.baseStyle.remove()
      state.baseStyle = null
    }
  } catch (error) {
    console.error('Failed to rebuild Tailwind runtime styles.', error)
  }
}

async function buildIncrementalDocumentCss(targetDocument: Document): Promise<string> {
  const compiler = await getIncrementalCompiler()
  if (!compiler) {
    return getTailwindCompiledCss() ?? ''
  }

  return compiler.build(collectClassCandidates(targetDocument))
}

async function getIncrementalCompiler() {
  const sourceCss = getTailwindSourceCss()
  if (!sourceCss) {
    incrementalCompilerPromise = null
    incrementalCompilerSource = null
    return null
  }

  if (!incrementalCompilerPromise || incrementalCompilerSource !== sourceCss) {
    incrementalCompilerSource = sourceCss
    incrementalCompilerPromise = createTailwindCompiler(sourceCss)
  }

  return incrementalCompilerPromise
}

function getTailwindSourceCss(): string | null {
  return readRuntimeText(tailwindSourceCssPath)
}

function readRuntimeText(componentPath: string): string | null {
  const text = LiteWiki.getText(componentPath)
  return typeof text === 'string' && text.trim() !== '' ? text : null
}

async function createTailwindCompiler(sourceCss: string) {
  return compile(sourceCss, {
    base: getVirtualDirectoryPath(tailwindSourceCssPath),
    loadModule(id, base, resourceHint) {
      throw new Error(
        `Tailwind ${resourceHint} modules are not supported in the browser runtime yet: ${id} from ${base}`,
      )
    },
    loadStylesheet(id, base) {
      const builtinStylesheet = resolveBuiltinStylesheet(id, base)
      if (builtinStylesheet) {
        return Promise.resolve(builtinStylesheet)
      }

      const resolvedPath = resolveLiteWikiStylesheetPath(id, base)
      const content = readRuntimeText(resolvedPath)
      if (!content) {
        throw new Error(`Unable to resolve Tailwind stylesheet ${id} from ${base}.`)
      }

      return Promise.resolve({
        base: getVirtualDirectoryPath(resolvedPath),
        content,
        path: resolvedPath,
      })
    },
  })
}

function resolveBuiltinStylesheet(id: string, base: string) {
  if (id === 'tailwindcss') {
    return createBuiltinStylesheet('index.css')
  }

  const normalizedBuiltinId = normalizeBuiltinStylesheetId(id, base)
  if (!normalizedBuiltinId) {
    return null
  }

  if (!(normalizedBuiltinId in tailwindBuiltinStylesheets)) {
    throw new Error(`Unsupported Tailwind builtin stylesheet: ${id}`)
  }

  return createBuiltinStylesheet(normalizedBuiltinId as keyof typeof tailwindBuiltinStylesheets)
}

function normalizeBuiltinStylesheetId(id: string, base: string): string | null {
  if (
    id === 'tailwindcss/preflight'
    || id === 'tailwindcss/preflight.css'
    || id === 'tailwindcss/theme'
    || id === 'tailwindcss/theme.css'
    || id === 'tailwindcss/utilities'
    || id === 'tailwindcss/utilities.css'
  ) {
    return id.replace(/^tailwindcss\//, '').replace(/^(preflight|theme|utilities)$/, '$1.css')
  }

  if (!base.startsWith(tailwindBuiltinBasePath)) {
    return null
  }

  if (id === './preflight.css' || id === './theme.css' || id === './utilities.css') {
    return id.slice(2)
  }

  return null
}

function createBuiltinStylesheet(fileName: keyof typeof tailwindBuiltinStylesheets) {
  return {
    base: tailwindBuiltinBasePath,
    content: tailwindBuiltinStylesheets[fileName],
    path: `${tailwindBuiltinBasePath}${fileName}`,
  }
}

function resolveLiteWikiStylesheetPath(id: string, base: string): string {
  if (id.startsWith('$:/')) {
    return id
  }

  if (id.startsWith('/')) {
    return `$:/${id.replace(/^\/+/, '')}`
  }

  if (!base.startsWith('$:/')) {
    throw new Error(`Unsupported Tailwind stylesheet base path: ${base}`)
  }

  const resolvedUrl = new URL(id, toLiteWikiUrl(base))
  return `$:/${decodeURIComponent(resolvedUrl.pathname).replace(/^\/+/, '')}`
}

function toLiteWikiUrl(virtualDirectoryPath: string): string {
  return new URL(virtualDirectoryPath.slice(3), 'lite-wiki:///').toString()
}

function getVirtualDirectoryPath(componentPath: string): string {
  const lastSlashIndex = componentPath.lastIndexOf('/')
  return componentPath.slice(0, lastSlashIndex + 1)
}

function ensureStyleElement(
  targetDocument: Document,
  marker: 'base' | 'live',
  textContent: string | null,
  type: string,
): HTMLStyleElement {
  const existingStyle = findTaggedElement(targetDocument, marker)
  if (existingStyle) {
    if (existingStyle.type !== type) {
      existingStyle.type = type
    }

    if (existingStyle.textContent !== (textContent ?? '')) {
      existingStyle.textContent = textContent ?? ''
    }

    return existingStyle
  }

  const style = targetDocument.createElement('style')
  style.type = type
  style.setAttribute(tailwindMarkerAttribute, marker)
  style.textContent = textContent ?? ''
  getDocumentHead(targetDocument).append(style)
  return style
}

function findTaggedElement(targetDocument: Document, marker: string): HTMLStyleElement | null {
  return targetDocument.querySelector(
    `style[${tailwindMarkerAttribute}="${marker}"]`,
  ) as HTMLStyleElement | null
}

function getDocumentHead(targetDocument: Document): HTMLHeadElement {
  if (targetDocument.head) {
    return targetDocument.head
  }

  const head = targetDocument.createElement('head')
  targetDocument.documentElement.prepend(head)
  return head
}

function extractClassCandidatesFromHtml(html: string): string[] {
  const parser = new DOMParser()
  const previewDocument = parser.parseFromString(html, 'text/html')
  return collectClassCandidates(previewDocument)
}

function collectClassCandidates(targetDocument: Document): string[] {
  const candidates = new Set<string>()

  addClassCandidates(candidates, targetDocument.documentElement)
  addClassCandidates(candidates, targetDocument.body)

  for (const element of targetDocument.querySelectorAll('[class]')) {
    addClassCandidates(candidates, element)
  }

  return [...candidates]
}

function addClassCandidates(candidates: Set<string>, element: Element | null) {
  if (!element) {
    return
  }

  for (const className of element.classList) {
    if (className !== '') {
      candidates.add(className)
    }
  }
}
