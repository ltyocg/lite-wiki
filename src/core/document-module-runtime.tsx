import LiteWiki from '#lite-wiki/runtime'
import {compile} from '@mdx-js/mdx'
import type {ReactNode} from 'react'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import remarkGfm from 'remark-gfm'
import {
  createComponentPath,
  createLocalStylePath,
  type LiteWikiComponentPath,
  type LiteWikiDocumentPath,
  type LiteWikiLocalStylePath,
  parseComponentReference,
  parseLocalComponentFilePath,
  parseLocalStyleFilePath
} from '../features/wiki/lib/wiki-paths.ts'
import type {LiteWikiDocumentContentType, LiteWikiUserComponentEntity, LiteWikiUserStyleEntity} from '../features/wiki/types.ts'
import i18n from './i18n.ts'
import {createLocalCssModuleSource} from './runtime-css-module.ts'
import {transpileJsxModule} from './runtime-jsx.ts'

const RUNTIME_IMPORT_SPECIFIER = '#lite-wiki/runtime'
const previewModuleRegistryKeyDescription = 'lite-wiki.preview-module-registry'
const plainDocumentClassName = 'lw-document-plain'
const localComponentFilePrefix = '$:/local/components/'
const localCssModuleSuffix = '.module.css'

type PreviewDocument = {
  contentType: LiteWikiDocumentContentType
  kind: 'document'
  path: LiteWikiDocumentPath
  source: string
  title: string
}

type PreviewComponent = Pick<
  LiteWikiUserComponentEntity,
  'contentType' | 'id' | 'kind' | 'path' | 'source' | 'title'
>
type PreviewEntity = PreviewDocument | PreviewComponent
type PreviewStyle = Pick<LiteWikiUserStyleEntity, 'contentType' | 'path' | 'source' | 'title'>

type DocumentRuntimeModule = {
  default?: unknown
  [key: string]: unknown
}

type CompiledPreviewModule = {
  dependencies: LiteWikiComponentPath[]
  source: string
}

type PreviewModuleRegistry = Record<
  string,
  {
    jsxRuntime: Record<string, unknown>
    react: Record<string, unknown>
    runtime: Record<string, unknown>
  }
>

type LiteWikiPreviewCompileError = Error & {
  hint?: string
  origin?: string
  reason?: string
  title?: string
}

let previewScopeCounter = 0

export async function compileEntityForPreview(options: {
  currentEntity: PreviewEntity
  userComponents: PreviewComponent[]
  userStyles: PreviewStyle[]
}): Promise<{
  default: (props: { components?: Record<string, unknown> }) => ReactNode
}> {
  const { currentEntity, userComponents, userStyles } = options
  const currentComponentPath = currentEntity.kind === 'component' ? currentEntity.path : undefined
  const componentMap = new Map<LiteWikiComponentPath, PreviewComponent>(
    userComponents.map((component) => [component.path, component]),
  )
  const styleMap = new Map<LiteWikiLocalStylePath, PreviewStyle>(
    userStyles.map((style) => [style.path, style]),
  )
  const compiledModuleCache = new Map<LiteWikiComponentPath, Promise<CompiledPreviewModule>>()
  const moduleUrls = new Map<LiteWikiComponentPath, string>()
  const auxiliaryModuleUrls = new Map<string, string>()
  const scopeId = registerPreviewScope()
  let reactModuleUrl: string | null = null
  let jsxRuntimeModuleUrl: string | null = null
  let runtimeModuleUrl: string | null = null

  try {
    const compiledSource = await compileEntitySource(currentEntity)
    await Promise.all(
      collectComponentDependencies(compiledSource, currentComponentPath).map((dependency) =>
        ensureCompiledComponent(dependency, []),
      ),
    )
    reactModuleUrl = createImportableModuleUrl(
      createRegistryBackedModuleSource(scopeId, 'react', React),
    )
    jsxRuntimeModuleUrl = createImportableModuleUrl(
      createRegistryBackedModuleSource(scopeId, 'jsxRuntime', jsxRuntime),
    )
    runtimeModuleUrl = createImportableModuleUrl(
      createRegistryBackedModuleSource(scopeId, 'runtime', LiteWiki),
    )
    const compiledRuntimeModuleUrl = await createRuntimeModuleUrl(
      compiledSource,
      currentComponentPath,
    )

    try {
      const runtimeModule = (await import(compiledRuntimeModuleUrl)) as DocumentRuntimeModule

      return {
        default: function PreviewEntityModule(props) {
          const defaultExport = runtimeModule.default

          if (typeof defaultExport === 'function') {
            return React.createElement(
              defaultExport as React.ComponentType<{ components?: Record<string, unknown> }>,
              { components: props.components },
            )
          }

          if (React.isValidElement(defaultExport)) {
            return defaultExport
          }

          if (defaultExport === null || defaultExport === undefined) {
            return null
          }

          return React.createElement(
            'pre',
            { className: plainDocumentClassName },
            String(defaultExport),
          )
        },
      }
    } finally {
      URL.revokeObjectURL(compiledRuntimeModuleUrl)
    }
  } finally {
    if (reactModuleUrl) URL.revokeObjectURL(reactModuleUrl)
    if (jsxRuntimeModuleUrl) URL.revokeObjectURL(jsxRuntimeModuleUrl)
    if (runtimeModuleUrl) URL.revokeObjectURL(runtimeModuleUrl)
    for (const moduleUrl of moduleUrls.values()) {
      URL.revokeObjectURL(moduleUrl)
    }
    for (const moduleUrl of auxiliaryModuleUrls.values()) {
      URL.revokeObjectURL(moduleUrl)
    }
    unregisterPreviewScope(scopeId)
  }

  async function ensureCompiledComponent(
    path: LiteWikiComponentPath,
    stack: LiteWikiComponentPath[],
  ): Promise<CompiledPreviewModule> {
    if (stack.includes(path)) {
      throw createDocumentModuleError(
        `暂不支持循环组件导入：${[...stack, path].join(' -> ')}`,
        'lite-wiki:component-import',
      )
    }

    const existingPromise = compiledModuleCache.get(path)
    if (existingPromise) return existingPromise

    const nextPromise = (async () => {
      const component = componentMap.get(path)
      if (!component) {
        throw createDocumentModuleError(
          `未找到可导入的组件“${path}”。`,
          'lite-wiki:component-import',
        )
      }

      const compiledModule = await compileComponentToEsm(component)
      await Promise.all(
        compiledModule.dependencies.map((dependency) =>
          ensureCompiledComponent(dependency, [...stack, path]),
        ),
      )
      return compiledModule
    })()

    compiledModuleCache.set(path, nextPromise)
    return nextPromise
  }

  async function createComponentModuleUrl(path: LiteWikiComponentPath): Promise<string> {
    const existingUrl = moduleUrls.get(path)
    if (existingUrl) return existingUrl

    const compiledModule = await ensureCompiledComponent(path, [])
    const nextUrl = await createRuntimeModuleUrl(compiledModule.source, path)
    moduleUrls.set(path, nextUrl)
    return nextUrl
  }

  async function createRuntimeModuleUrl(
    source: string,
    originPath?: LiteWikiComponentPath,
  ): Promise<string> {
    const dependencyUrls = await Promise.all(
      collectRuntimeDependencies(source, originPath).map(
        async (specifier) =>
          [specifier, await resolveDependencyModuleUrl(specifier, originPath)] as const,
      ),
    )

    return createImportableModuleUrl(
      rewriteModuleSpecifiers(
        source,
        Object.fromEntries([
          ['react', reactModuleUrl ?? ''],
          ['react/jsx-runtime', jsxRuntimeModuleUrl ?? ''],
          [RUNTIME_IMPORT_SPECIFIER, runtimeModuleUrl ?? ''],
          ...dependencyUrls,
        ]),
      ),
    )
  }

  async function resolveDependencyModuleUrl(
    specifier: string,
    originPath?: LiteWikiComponentPath,
  ): Promise<string> {
    const componentPath = resolveComponentDependencyPath(specifier, originPath)
    if (componentPath) {
      return createComponentModuleUrl(componentPath)
    }
    const localCssModuleFilePath = resolveLocalCssModuleFilePath(specifier, originPath)
    if (localCssModuleFilePath) {
      const styleFile = styleMap.get(localCssModuleFilePath)
      const file = styleFile
        ? {
            text: styleFile.source,
            type: styleFile.contentType,
          }
        : LiteWiki.getFile(localCssModuleFilePath)
      if (!file) {
        throw createDocumentModuleError(
          `未找到可导入的 CSS Module“${localCssModuleFilePath}”。`,
          'lite-wiki:preview-import',
        )
      }
      if (file.type !== 'text/css') {
        throw createDocumentModuleError(
          `本地 CSS Module 不是有效的 CSS 文件：${localCssModuleFilePath}`,
          'lite-wiki:preview-import',
        )
      }
      return createAuxiliaryModuleUrl(
        localCssModuleFilePath,
        createLocalCssModuleSource(file.text, localCssModuleFilePath),
      )
    }
    if (isVarFileSpecifier(specifier)) {
      return createAuxiliaryModuleUrl(specifier, createVarModuleSource(specifier))
    }
    throw createDocumentModuleError(`不支持的模块导入：${specifier}`, 'lite-wiki:preview-import')
  }

  function createAuxiliaryModuleUrl(specifier: string, source: string): string {
    const existingUrl = auxiliaryModuleUrls.get(specifier)
    if (existingUrl) return existingUrl

    const nextUrl = createImportableModuleUrl(source)
    auxiliaryModuleUrls.set(specifier, nextUrl)
    return nextUrl
  }
}

async function compileEntitySource(entity: PreviewEntity): Promise<string> {
  if (entity.kind === 'component') {
    const source = compileComponentSource(entity)
    validateSupportedImports(source, 'lite-wiki:component-import', entity.path)
    return source
  }

  const source = String(
    await compile(entity.source, {
      format: entity.contentType === 'text/markdown' ? 'md' : 'mdx',
      jsx: false,
      outputFormat: 'program',
      remarkPlugins: [remarkGfm],
    }),
  )

  validateSupportedImports(source, 'lite-wiki:document-import')
  return source
}

async function compileComponentToEsm(component: PreviewComponent): Promise<CompiledPreviewModule> {
  const source = compileComponentSource(component)
  const dependencies = collectComponentDependencies(source, component.path)
  validateSupportedImports(source, 'lite-wiki:component-import', component.path)

  return {
    dependencies,
    source,
  }
}

function compileComponentSource(component: PreviewComponent): string {
  validateJsxModuleSource(component.source)
  return transpileJsxModule(component.source, {
    fileName: component.id,
    typescript: component.contentType === 'text/tsx',
  })
}

function collectModuleSpecifiers(source: string): string[] {
  const specifiers = new Set<string>()
  for (const statement of collectStaticImportStatements(source)) {
    specifiers.add(statement.specifier)
  }

  return [...specifiers]
}

function collectComponentDependencies(
  source: string,
  originPath?: LiteWikiComponentPath,
): LiteWikiComponentPath[] {
  return collectModuleSpecifiers(source)
    .map((specifier) => resolveComponentDependencyPath(specifier, originPath))
    .filter((path): path is LiteWikiComponentPath => Boolean(path))
}

function collectRuntimeDependencies(source: string, originPath?: LiteWikiComponentPath): string[] {
  return collectModuleSpecifiers(source).filter((specifier) => {
    return (
      resolveComponentDependencyPath(specifier, originPath) !== null ||
      resolveLocalCssModuleFilePath(specifier, originPath) !== null ||
      isVarFileSpecifier(specifier)
    )
  })
}

function rewriteModuleSpecifiers(source: string, replacements: Record<string, string>): string {
  const matches = collectStaticImportStatements(source)
    .map((statement) => {
      const replacement = replacements[statement.specifier]
      return replacement
        ? {
            replacement,
            specifierEnd: statement.specifierEnd,
            specifierStart: statement.specifierStart,
          }
        : null
    })
    .filter(
      (match): match is { replacement: string; specifierEnd: number; specifierStart: number } =>
        Boolean(match),
    )

  if (matches.length === 0) return source

  let rewrittenSource = ''
  let cursor = 0

  for (const match of matches) {
    rewrittenSource += source.slice(cursor, match.specifierStart)
    rewrittenSource += match.replacement
    cursor = match.specifierEnd
  }

  rewrittenSource += source.slice(cursor)
  return rewrittenSource
}

type StaticImportStatement = {
  specifier: string
  specifierEnd: number
  specifierStart: number
  statementEnd: number
}

function collectStaticImportStatements(source: string): StaticImportStatement[] {
  const statements: StaticImportStatement[] = []
  let cursor = 0

  while (cursor < source.length) {
    if (source[cursor] === "'" || source[cursor] === '"') {
      cursor = skipQuotedString(source, cursor)
      continue
    }
    if (source[cursor] === '`') {
      cursor = skipTemplateString(source, cursor)
      continue
    }
    if (isLineCommentStart(source, cursor)) {
      cursor = skipLineComment(source, cursor)
      continue
    }
    if (isBlockCommentStart(source, cursor)) {
      cursor = skipBlockComment(source, cursor)
      continue
    }
    if (hasTokenBoundary(source, cursor, 'import')) {
      const statement = parseImportStatement(source, cursor)
      if (statement) {
        statements.push(statement)
        cursor = statement.statementEnd
        continue
      }
    }
    if (hasTokenBoundary(source, cursor, 'export')) {
      const statement = parseExportFromStatement(source, cursor)
      if (statement) {
        statements.push(statement)
        cursor = statement.statementEnd
        continue
      }
    }

    cursor += 1
  }

  return statements
}

function parseImportStatement(
  source: string,
  statementStart: number,
): StaticImportStatement | null {
  if (!hasTokenBoundary(source, statementStart, 'import')) return null

  let cursor = skipStatementSpacing(source, statementStart + 'import'.length)
  if (source[cursor] === '(' || source[cursor] === '.') return null

  if (source[cursor] === "'" || source[cursor] === '"') {
    return readModuleSpecifier(source, cursor)
  }

  while (cursor < source.length) {
    if (source[cursor] === ';') return null
    if (source[cursor] === "'" || source[cursor] === '"') {
      cursor = skipQuotedString(source, cursor)
      continue
    }
    if (source[cursor] === '`') {
      cursor = skipTemplateString(source, cursor)
      continue
    }
    if (isLineCommentStart(source, cursor)) {
      cursor = skipLineComment(source, cursor)
      continue
    }
    if (isBlockCommentStart(source, cursor)) {
      cursor = skipBlockComment(source, cursor)
      continue
    }
    if (hasTokenBoundary(source, cursor, 'from')) {
      return readModuleSpecifier(source, skipStatementSpacing(source, cursor + 'from'.length))
    }
    cursor += 1
  }

  return null
}

function parseExportFromStatement(
  source: string,
  statementStart: number,
): StaticImportStatement | null {
  if (!hasTokenBoundary(source, statementStart, 'export')) return null

  let cursor = skipStatementSpacing(source, statementStart + 'export'.length)

  while (cursor < source.length) {
    if (source[cursor] === ';') return null
    if (source[cursor] === "'" || source[cursor] === '"') {
      cursor = skipQuotedString(source, cursor)
      continue
    }
    if (source[cursor] === '`') {
      cursor = skipTemplateString(source, cursor)
      continue
    }
    if (isLineCommentStart(source, cursor)) {
      cursor = skipLineComment(source, cursor)
      continue
    }
    if (isBlockCommentStart(source, cursor)) {
      cursor = skipBlockComment(source, cursor)
      continue
    }
    if (hasTokenBoundary(source, cursor, 'from')) {
      return readModuleSpecifier(source, skipStatementSpacing(source, cursor + 'from'.length))
    }
    cursor += 1
  }

  return null
}

function readModuleSpecifier(source: string, quoteIndex: number): StaticImportStatement | null {
  const quote = source[quoteIndex]
  if (quote !== "'" && quote !== '"') return null

  let cursor = quoteIndex + 1

  while (cursor < source.length) {
    if (source[cursor] === '\\') {
      cursor += 2
      continue
    }
    if (source[cursor] === quote) {
      return {
        specifier: source.slice(quoteIndex + 1, cursor),
        specifierEnd: cursor,
        specifierStart: quoteIndex + 1,
        statementEnd: cursor + 1,
      }
    }
    cursor += 1
  }

  return null
}

function skipInlineWhitespace(source: string, index: number): number {
  let cursor = index
  while (cursor < source.length && (source[cursor] === ' ' || source[cursor] === '\t')) {
    cursor += 1
  }
  return cursor
}

function skipStatementSpacing(source: string, index: number): number {
  let cursor = index

  while (cursor < source.length) {
    const inlineWhitespaceEnd = skipInlineWhitespace(source, cursor)
    if (inlineWhitespaceEnd !== cursor) {
      cursor = inlineWhitespaceEnd
      continue
    }
    if (source[cursor] === '\n' || source[cursor] === '\r') {
      cursor += 1
      continue
    }
    if (isLineCommentStart(source, cursor)) {
      cursor = skipLineComment(source, cursor)
      continue
    }
    if (isBlockCommentStart(source, cursor)) {
      cursor = skipBlockComment(source, cursor)
      continue
    }
    break
  }

  return cursor
}

function skipQuotedString(source: string, quoteIndex: number): number {
  const quote = source[quoteIndex]
  let cursor = quoteIndex + 1

  while (cursor < source.length) {
    if (source[cursor] === '\\') {
      cursor += 2
      continue
    }
    if (source[cursor] === quote) {
      return cursor + 1
    }
    cursor += 1
  }

  return source.length
}

function skipTemplateString(source: string, templateStart: number): number {
  let cursor = templateStart + 1

  while (cursor < source.length) {
    if (source[cursor] === '\\') {
      cursor += 2
      continue
    }
    if (source[cursor] === '`') {
      return cursor + 1
    }
    if (source[cursor] === '$' && source[cursor + 1] === '{') {
      cursor = skipTemplateExpression(source, cursor + 2)
      continue
    }
    cursor += 1
  }

  return source.length
}

function skipTemplateExpression(source: string, expressionStart: number): number {
  let cursor = expressionStart
  let depth = 1

  while (cursor < source.length && depth > 0) {
    if (source[cursor] === "'" || source[cursor] === '"') {
      cursor = skipQuotedString(source, cursor)
      continue
    }
    if (source[cursor] === '`') {
      cursor = skipTemplateString(source, cursor)
      continue
    }
    if (isLineCommentStart(source, cursor)) {
      cursor = skipLineComment(source, cursor)
      continue
    }
    if (isBlockCommentStart(source, cursor)) {
      cursor = skipBlockComment(source, cursor)
      continue
    }
    if (source[cursor] === '{') {
      depth += 1
      cursor += 1
      continue
    }
    if (source[cursor] === '}') {
      depth -= 1
      cursor += 1
      continue
    }
    cursor += 1
  }

  return cursor
}

function hasTokenBoundary(source: string, start: number, token: string): boolean {
  if (!source.startsWith(token, start)) return false

  const before = source[start - 1]
  const after = source[start + token.length]

  return !isIdentifierCharacter(before) && !isIdentifierCharacter(after)
}

function isIdentifierCharacter(value: string | undefined): boolean {
  return value !== undefined && /[A-Za-z0-9_$]/.test(value)
}

function isLineCommentStart(source: string, index: number): boolean {
  return source[index] === '/' && source[index + 1] === '/'
}

function isBlockCommentStart(source: string, index: number): boolean {
  return source[index] === '/' && source[index + 1] === '*'
}

function skipLineComment(source: string, commentStart: number): number {
  const lineBreakIndex = source.indexOf('\n', commentStart + 2)
  return lineBreakIndex === -1 ? source.length : lineBreakIndex + 1
}

function skipBlockComment(source: string, commentStart: number): number {
  const commentEnd = source.indexOf('*/', commentStart + 2)
  return commentEnd === -1 ? source.length : commentEnd + 2
}

function validateSupportedImports(
  source: string,
  origin: string,
  originPath?: LiteWikiComponentPath,
) {
  for (const specifier of collectModuleSpecifiers(source)) {
    if (!isSupportedSpecifier(specifier, originPath)) {
      throw createDocumentModuleError(`不支持的模块导入：${specifier}`, origin)
    }
  }
}

function isSupportedSpecifier(specifier: string, originPath?: LiteWikiComponentPath): boolean {
  return (
    specifier === RUNTIME_IMPORT_SPECIFIER ||
    specifier === 'react' ||
    specifier === 'react/jsx-runtime' ||
    resolveComponentDependencyPath(specifier, originPath) !== null ||
    resolveLocalCssModuleFilePath(specifier, originPath) !== null ||
    isVarFileSpecifier(specifier)
  )
}

function resolveComponentDependencyPath(
  specifier: string,
  originPath?: LiteWikiComponentPath,
): LiteWikiComponentPath | null {
  const relativePath = resolveRelativeLocalComponentPath(specifier, originPath)
  if (relativePath) {
    try {
      return createComponentPath(relativePath)
    } catch {
      return null
    }
  }

  return (
    parseComponentReference(specifier)?.path ?? parseLocalComponentFilePath(specifier)?.path ?? null
  )
}

function resolveLocalCssModuleFilePath(
  specifier: string,
  originPath?: LiteWikiComponentPath,
) : LiteWikiLocalStylePath | null {
  if (isAbsoluteLocalCssModuleSpecifier(specifier)) {
    return parseLocalStyleFilePath(specifier)?.path ?? null
  }

  const relativePath = resolveRelativeLocalComponentPath(specifier, originPath)
  if (!relativePath || !relativePath.endsWith(localCssModuleSuffix)) {
    return null
  }

  try {
    return createLocalStylePath(relativePath)
  } catch {
    return null
  }
}

function isAbsoluteLocalCssModuleSpecifier(specifier: string): boolean {
  return specifier.startsWith(localComponentFilePrefix) && specifier.endsWith(localCssModuleSuffix)
}

function resolveRelativeLocalComponentPath(
  specifier: string,
  originPath?: LiteWikiComponentPath,
): string | null {
  if (!originPath || !isRelativeImportSpecifier(specifier)) {
    return null
  }

  return resolveLocalComponentRelativePath(originPath.slice(3), specifier)
}

function isRelativeImportSpecifier(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../')
}

function resolveLocalComponentRelativePath(fromFilePath: string, specifier: string): string | null {
  const resolvedSegments = fromFilePath.split('/')
  resolvedSegments.pop()

  for (const segment of specifier.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (resolvedSegments.length === 0) {
        return null
      }
      resolvedSegments.pop()
      continue
    }
    resolvedSegments.push(segment)
  }

  return resolvedSegments.join('/')
}

function isVarFileSpecifier(specifier: string): boolean {
  return specifier.startsWith('$:/var/')
}

function createVarModuleSource(specifier: string): string {
  const file = LiteWiki.getFile(specifier)
  if (!file) {
    throw createDocumentModuleError(
      `未找到可导入的变量文件“${specifier}”。`,
      'lite-wiki:var-import',
    )
  }

  if (file.type === 'application/json' || specifier.endsWith('.json')) {
    try {
      return `export default ${JSON.stringify(JSON.parse(file.text))};`
    } catch (error) {
      throw createDocumentModuleError(
        `变量文件 ${specifier} 不是有效的 JSON：${error instanceof Error ? error.message : String(error)}`,
        'lite-wiki:var-import',
      )
    }
  }

  return `export default ${JSON.stringify(file.text)};`
}

function createImportableModuleUrl(source: string): string {
  return URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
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
    `if (!scope) throw new Error('未找到 LiteWiki 预览模块作用域。');`,
    `const exportsObject = scope[${JSON.stringify(registryField)}] ?? {};`,
    ...exportNames.map((name) => `export const ${name} = exportsObject[${JSON.stringify(name)}];`),
    'export default exportsObject;',
  ]

  return lines.join('\n')
}

function registerPreviewScope(): string {
  const scopeId = `preview-${Date.now().toString(36)}-${previewScopeCounter}`
  previewScopeCounter += 1
  getPreviewModuleRegistry()[scopeId] = {
    jsxRuntime,
    react: React,
    runtime: LiteWiki,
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
  return name !== 'default' && name !== '__esModule' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)
}

function createDocumentModuleError(message: string, origin: string): LiteWikiPreviewCompileError {
  const error = new Error(message) as LiteWikiPreviewCompileError

  error.origin = origin
  error.reason = message
  return error
}

function validateJsxModuleSource(source: string) {
  if (!hasDefaultExport(source)) {
    const error = createDocumentModuleError(
      i18n.t('jsxDefaultExportRequiredMessage'),
      'lite-wiki:jsx-module',
    )
    error.hint = i18n.t('jsxDefaultExportRequiredHint')
    error.title = i18n.t('jsxDefaultExportRequiredTitle')
    throw error
  }

  if (hasNonDefaultExport(source)) {
    const error = createDocumentModuleError(
      i18n.t('jsxNamedExportUnsupportedMessage'),
      'lite-wiki:jsx-module',
    )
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
