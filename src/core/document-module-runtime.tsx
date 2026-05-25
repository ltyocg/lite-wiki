import {compile} from '@mdx-js/mdx'
import type {ReactNode} from 'react'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import remarkGfm from 'remark-gfm'
import type {LiteWikiDocument} from '../features/wiki/types.ts'
import i18n from './i18n.ts'
import {transpileJsxModule} from './runtime-jsx.ts'

const CONTROLLED_IMPORT_SPECIFIER = '#lite-wiki/mdx'
const DOCUMENT_IMPORT_PREFIX = '#lite-wiki/docs/'
const previewModuleRegistryKeyDescription = 'lite-wiki.preview-module-registry'
const plainDocumentClassName = [
  'whitespace-pre-wrap break-words rounded-2xl border border-slate-200 bg-slate-50/80',
  'p-4 font-mono text-sm leading-7 text-slate-800',
  'dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100',
].join(' ')

type PreviewDocument = Pick<LiteWikiDocument, 'contentType' | 'text' | 'title'>

type DocumentRuntimeModule = {
  default?: unknown
  [key: string]: unknown
}

type CompiledPreviewModule = {
  dependencies: string[]
  source: string
}

type PreviewModuleRegistry = Record<string, {
  controlledComponents: Record<string, unknown>
  jsxRuntime: Record<string, unknown>
  react: Record<string, unknown>
}>

let previewScopeCounter = 0

export async function compileDocumentForPreview(options: {
  controlledComponents: Record<string, unknown>
  currentDocument: PreviewDocument
  documents: PreviewDocument[]
}): Promise<{
  default: (props: {components?: Record<string, unknown>}) => ReactNode
}> {
  const {controlledComponents, currentDocument, documents} = options
  const currentTitle = currentDocument.title.trim() === ''
    ? '__preview__'
    : currentDocument.title
  const documentMap = new Map<string, PreviewDocument>(
    documents.map((document) => [document.title, document]),
  )

  documentMap.set(currentTitle, {
    ...currentDocument,
    title: currentTitle,
  })

  const compiledModuleCache = new Map<string, Promise<CompiledPreviewModule>>()
  const moduleUrls = new Map<string, string>()
  const scopeId = registerPreviewScope(controlledComponents)
  let controlledModuleUrl: string | null = null
  let reactModuleUrl: string | null = null
  let jsxRuntimeModuleUrl: string | null = null

  try {
    await ensureCompiled(currentTitle, [])
    controlledModuleUrl = createImportableModuleUrl(createControlledComponentsModuleSource(scopeId, controlledComponents))
    reactModuleUrl = createImportableModuleUrl(createRegistryBackedModuleSource(scopeId, 'react', React))
    jsxRuntimeModuleUrl = createImportableModuleUrl(createRegistryBackedModuleSource(scopeId, 'jsxRuntime', jsxRuntime))
    const runtimeModuleUrl = await createDocumentModuleUrl(currentTitle)
    const runtimeModule = await import(/* @vite-ignore */ runtimeModuleUrl) as DocumentRuntimeModule

    return {
      default: function PreviewDocumentModule(props) {
        const defaultExport = runtimeModule.default

        if (typeof defaultExport === 'function') {
          return React.createElement(
            defaultExport as React.ComponentType<{components?: Record<string, unknown>}>,
            {components: props.components},
          )
        }

        if (React.isValidElement(defaultExport)) {
          return defaultExport
        }

        if (defaultExport === null || defaultExport === undefined) {
          return null
        }

        return React.createElement('pre', {className: plainDocumentClassName}, String(defaultExport))
      },
    }
  } finally {
    if (controlledModuleUrl) {
      URL.revokeObjectURL(controlledModuleUrl)
    }

    if (reactModuleUrl) {
      URL.revokeObjectURL(reactModuleUrl)
    }

    if (jsxRuntimeModuleUrl) {
      URL.revokeObjectURL(jsxRuntimeModuleUrl)
    }

    for (const moduleUrl of moduleUrls.values()) {
      URL.revokeObjectURL(moduleUrl)
    }

    unregisterPreviewScope(scopeId)
  }

  async function ensureCompiled(title: string, stack: string[]): Promise<CompiledPreviewModule> {
    if (stack.includes(title)) {
      throw createDocumentModuleError(
        `暂不支持循环文档导入：${[...stack, title].join(' -> ')}`,
        'lite-wiki:document-import',
      )
    }

    const existingCodePromise = compiledModuleCache.get(title)
    if (existingCodePromise) {
      return existingCodePromise
    }

    const nextCodePromise = (async () => {
      const document = getDocumentByTitle(title)
      const compiledModule = await compileDocumentToEsm(document)
      await Promise.all(compiledModule.dependencies.map((dependency) => ensureCompiled(dependency, [...stack, title])))
      return compiledModule
    })()

    compiledModuleCache.set(title, nextCodePromise)
    return nextCodePromise
  }

  async function createDocumentModuleUrl(title: string): Promise<string> {
    const existingUrl = moduleUrls.get(title)
    if (existingUrl) {
      return existingUrl
    }

    const compiledModule = await ensureCompiled(title, [])
    const dependencyUrls = await Promise.all(compiledModule.dependencies.map(async (dependencyTitle) => (
      [dependencyTitle, await createDocumentModuleUrl(dependencyTitle)] as const
    )))
    const rewrittenSource = rewriteModuleSpecifiers(
      compiledModule.source,
      Object.fromEntries([
        [CONTROLLED_IMPORT_SPECIFIER, controlledModuleUrl ?? ''],
        ['react', reactModuleUrl ?? ''],
        ['react/jsx-runtime', jsxRuntimeModuleUrl ?? ''],
        ...dependencyUrls.map(([dependencyTitle, dependencyUrl]) => [toDocumentImportSpecifier(dependencyTitle), dependencyUrl]),
      ]),
    )
    const moduleUrl = createImportableModuleUrl(rewrittenSource)
    moduleUrls.set(title, moduleUrl)
    return moduleUrl
  }

  function getDocumentByTitle(title: string): PreviewDocument {
    const document = documentMap.get(title)
    if (!document) {
      throw createDocumentModuleError(`未找到可导入的文档“${title}”。`, 'lite-wiki:document-import')
    }

    return document
  }
}

async function compileDocumentToEsm(document: PreviewDocument): Promise<CompiledPreviewModule> {
  if (document.contentType === 'text/html' || document.contentType === 'text/plain') {
    throw createDocumentModuleError(
      `文档“${document.title}”的类型 ${document.contentType} 不能作为可导入模块使用。`,
      'lite-wiki:document-module',
    )
  }

  const source = document.contentType === 'text/jsx'
    ? transpileJsxModule(createJsxModuleSource(document.text), {
      fileName: createDocumentFileName(document, 'jsx'),
    })
    : String(await compile(document.text, {
      format: document.contentType === 'text/markdown' ? 'md' : 'mdx',
      jsx: false,
      outputFormat: 'program',
      remarkPlugins: [remarkGfm],
    }))
  const imports = collectModuleSpecifiers(source)

  for (const specifier of imports) {
    if (!isSupportedDocumentSpecifier(specifier)) {
      throw createDocumentModuleError(`不支持的文档模块导入：${specifier}`, 'lite-wiki:document-import')
    }
  }

  return {
    dependencies: imports
      .filter((specifier) => specifier.startsWith(DOCUMENT_IMPORT_PREFIX))
      .map(resolveDocumentTitle),
    source,
  }
}

function createJsxModuleSource(source: string): string {
  const normalizedSource = source.replace(/\r\n/g, '\n')
  validateJsxModuleSource(normalizedSource)
  return normalizedSource
}

function collectModuleSpecifiers(source: string): string[] {
  const specifiers = new Set<string>()
  const importPattern = /\bimport\s*(?:[^'"]*?\s+from\s*)?(['"])([^'"]+)\1/g
  const exportPattern = /\bexport\s+[^'"]*?\s+from\s*(['"])([^'"]+)\1/g
  let match: RegExpExecArray | null

  while ((match = importPattern.exec(source)) !== null) {
    specifiers.add(match[2])
  }

  while ((match = exportPattern.exec(source)) !== null) {
    specifiers.add(match[2])
  }

  return [...specifiers]
}

function rewriteModuleSpecifiers(source: string, replacements: Record<string, string>): string {
  return source
    .replace(/\bimport\s*(?:[^'"]*?\s+from\s*)?(['"])([^'"]+)\1/g, (statement, quote: string, specifier: string) => {
      const replacement = replacements[specifier]
      return replacement
        ? statement.replace(`${quote}${specifier}${quote}`, `${quote}${replacement}${quote}`)
        : statement
    })
    .replace(/\bexport\s+[^'"]*?\s+from\s*(['"])([^'"]+)\1/g, (statement, quote: string, specifier: string) => {
      const replacement = replacements[specifier]
      return replacement
        ? statement.replace(`${quote}${specifier}${quote}`, `${quote}${replacement}${quote}`)
        : statement
    })
}

function isSupportedDocumentSpecifier(specifier: string): boolean {
  return specifier === CONTROLLED_IMPORT_SPECIFIER
    || specifier === 'react'
    || specifier === 'react/jsx-runtime'
    || specifier.startsWith(DOCUMENT_IMPORT_PREFIX)
}

function createDocumentFileName(document: PreviewDocument, suffix: string): string {
  const normalizedTitle = document.title.trim() === '' ? '__preview__' : document.title
  return `${normalizedTitle}.${suffix}`
}

function resolveDocumentTitle(specifier: string): string {
  return decodeURIComponent(specifier.slice(DOCUMENT_IMPORT_PREFIX.length))
}

function toDocumentImportSpecifier(title: string): string {
  return `${DOCUMENT_IMPORT_PREFIX}${encodeURIComponent(title)}`
}

function createImportableModuleUrl(source: string): string {
  return URL.createObjectURL(new Blob([source], {type: 'text/javascript'}))
}

function createControlledComponentsModuleSource(scopeId: string, controlledComponents: Record<string, unknown>): string {
  return createRegistryBackedModuleSource(scopeId, 'controlledComponents', controlledComponents)
}

function createRegistryBackedModuleSource(
  scopeId: string,
  registryField: keyof PreviewModuleRegistry[string],
  exportsObject: Record<string, unknown>,
): string {
  const exportNames = Object.keys(exportsObject).filter(isSafeExportName)
  const serializedScopeId = JSON.stringify(scopeId)
  const lines = [
    `const registry = globalThis[Symbol.for(${JSON.stringify(previewModuleRegistryKeyDescription)})] ?? {};`,
    `const scope = registry[${serializedScopeId}];`,
    `if (!scope) throw new Error('未找到 MDX 受控组件作用域。');`,
    `const exportsObject = scope[${JSON.stringify(registryField)}] ?? {};`,
    ...exportNames.map((name) => `export const ${name} = exportsObject[${JSON.stringify(name)}];`),
    'export default exportsObject;',
  ]

  return lines.join('\n')
}

function registerPreviewScope(controlledComponents: Record<string, unknown>): string {
  const scopeId = `preview-${Date.now().toString(36)}-${previewScopeCounter}`
  previewScopeCounter += 1
  getPreviewModuleRegistry()[scopeId] = {
    controlledComponents,
    jsxRuntime,
    react: React,
  }
  return scopeId
}

function unregisterPreviewScope(scopeId: string) {
  delete getPreviewModuleRegistry()[scopeId]
}

function getPreviewModuleRegistry(): PreviewModuleRegistry {
  const globalRecord = globalThis as Record<PropertyKey, unknown>
  const registryKey = Symbol.for(previewModuleRegistryKeyDescription)
  const existingRegistry = globalRecord[registryKey]

  if (existingRegistry && typeof existingRegistry === 'object') {
    return existingRegistry as PreviewModuleRegistry
  }

  const nextRegistry: PreviewModuleRegistry = {}
  globalRecord[registryKey] = nextRegistry
  return nextRegistry
}

function isSafeExportName(name: string): boolean {
  return name !== 'default'
    && name !== '__esModule'
    && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)
}

function createDocumentModuleError(message: string, origin: string): Error {
  const error = new Error(message) as Error & {
    hint?: string
    origin?: string
    reason?: string
    title?: string
  }

  error.origin = origin
  error.reason = message
  return error
}

function validateJsxModuleSource(source: string) {
  if (!hasDefaultExport(source)) {
    const error = createDocumentModuleError(
      i18n.t('jsxDefaultExportRequiredMessage'),
      'lite-wiki:jsx-module',
    ) as Error & {
      hint?: string
      title?: string
    }
    error.hint = i18n.t('jsxDefaultExportRequiredHint')
    error.title = i18n.t('jsxDefaultExportRequiredTitle')
    throw error
  }

  if (hasNonDefaultExport(source)) {
    const error = createDocumentModuleError(
      i18n.t('jsxNamedExportUnsupportedMessage'),
      'lite-wiki:jsx-module',
    ) as Error & {
      hint?: string
      title?: string
    }
    error.hint = i18n.t('jsxDefaultExportRequiredHint')
    error.title = i18n.t('jsxDefaultExportRequiredTitle')
    throw error
  }
}

function hasDefaultExport(source: string): boolean {
  return /(^|[\n\r;])\s*export\s+default\b/.test(source)
}

function hasNonDefaultExport(source: string): boolean {
  return /(^|[\n\r;])\s*export\s+(?!default\b)/.test(source)
}
