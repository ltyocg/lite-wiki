import { cssModuleServices, type CssModuleServices } from '@lite-wiki/css-modules/compiler'
import { transpileJsxModule } from '@lite-wiki/react/jsx'
import { iterateModuleRequests } from '@lite-wiki/runtime'
import {
  collectDynamicImportDiagnostics,
  collectModuleRequests,
  isRelativeImportSpecifier,
  type LiteWikiEntityContentType,
  type ModuleRequest,
  normalizeLiteWikiImportAttributes,
  normalizeModuleAttributesForCompiler,
  parseLiteWikiBundleResourceSpecifier,
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath,
  restoreModuleAttributesAfterCompiler
} from '@lite-wiki/wiki-domain/helpers'
import { getPreviewCompilerDependencies } from './preview-compiler-dependencies.ts'
import {
  collectPreviewRuntimeDependencies,
  createPreviewModuleRequestKey,
  isPreviewRuntimeModuleSpecifier
} from './preview-module-resolution.ts'
import { resolvePublicRuntimeModuleId } from './public-runtime-modules.ts'

export type PreviewCompileEntity = {
  contentType: LiteWikiEntityContentType
  kind: 'component' | 'document'
  path: string
  previewSource?: string
  source: string
  title: string
}

export type PreviewCompileResource = {
  moduleAlias?: string
  path: string
  text: string
  type: string
}

export type PreviewDiagnosticValues = Record<string, string | number>

/** 抛错点声明的翻译信息；key 由文案归属插件自己提供，显示侧直接使用。 */
export type PreviewErrorTranslation = {
  translationHintKey?: string
  translationKey: string
  translationTitleKey?: string
  values?: PreviewDiagnosticValues
}

export type PreviewDiagnostic = {
  column?: number
  hint?: string
  line?: number
  message: string
  origin?: string
  reason?: string
  title?: string
  /** 文案归属插件声明的完整 locale key；显示侧直接使用，不跨包查表。 */
  translationKey?: string
  translationHintKey?: string
  translationTitleKey?: string
  /** 供显示侧插值翻译的动态值（路径、导入说明符等）。 */
  values?: PreviewDiagnosticValues
}

export type PreviewModuleDependency = {
  bundle: 'components' | 'documents'
  path: string
}

export type CompiledPreviewModule = {
  cacheKey: string
  dependencies: PreviewModuleDependency[]
  path: string
  source: string
}

export type CompiledPreviewResource = {
  cacheKey: string
  path: string
  source: string
}

export type PreviewCompileResult = {
  cache: {
    hits: number
    misses: number
  }
  components: Record<string, CompiledPreviewModule>
  current: CompiledPreviewModule
  diagnostics: PreviewDiagnostic[]
  documents: Record<string, CompiledPreviewModule>
  previewSource: string | null
  styles: Record<string, CompiledPreviewResource>
}

export type PreviewCompileRequest = {
  components: PreviewCompileEntity[]
  currentEntity: PreviewCompileEntity
  documents: PreviewCompileEntity[]
  modules: PreviewCompileResource[]
  styles: PreviewCompileResource[]
}

export type PreviewCompilerCache = {
  modules: Map<string, CompiledPreviewModule>
  resources: Map<string, CompiledPreviewResource>
  maxEntries: number
}

export type PreviewCompilerOptions = {
  cache?: PreviewCompilerCache
  cssModuleServices?: CssModuleServices
  isCancelled?: () => boolean
}

export function createPreviewCompilerCache(maxEntries = 128): PreviewCompilerCache {
  return {
    modules: new Map(),
    resources: new Map(),
    maxEntries
  }
}

export async function compilePreviewRequest(
  request: PreviewCompileRequest,
  options: PreviewCompilerOptions = {}
): Promise<PreviewCompileResult> {
  const cache = options.cache ?? createPreviewCompilerCache()
  const stats = { hits: 0, misses: 0 }
  const componentMap = new Map<string, PreviewCompileEntity>()
  const documentMap = new Map<string, PreviewCompileEntity>()
  const styleMap = new Map<string, PreviewCompileResource>()
  const moduleIds = new Set(request.modules.map((module) => module.path))
  const moduleAliases = new Set(request.modules.flatMap((module) => (module.moduleAlias ? [module.moduleAlias] : [])))

  for (const component of request.components) {
    if (component.kind === 'component') componentMap.set(component.path, component)
  }
  for (const document of request.documents) {
    if (document.kind === 'document') documentMap.set(document.path, document)
  }
  for (const style of request.styles) styleMap.set(style.path, style)

  const compiledComponents = new Map<string, CompiledPreviewModule>()
  const compiledDocuments = new Map<string, CompiledPreviewModule>()
  const compiledStyles = new Map<string, CompiledPreviewResource>()
  const current = await compileEntity(request.currentEntity)
  const componentStack: string[] = []
  const documentStack: string[] = []

  if (request.currentEntity.kind === 'component') {
    compiledComponents.set(request.currentEntity.path, current)
  }

  if (request.currentEntity.kind === 'component') {
    componentStack.push(request.currentEntity.path)
    try {
      await ensureDependencies(current)
    } finally {
      componentStack.pop()
    }
  } else {
    documentStack.push(request.currentEntity.path)
    try {
      await ensureDependencies(current)
    } finally {
      documentStack.pop()
    }
  }

  let previewSource: string | null = null
  if (request.currentEntity.kind === 'component' && (request.currentEntity.previewSource?.trim() ?? '') !== '') {
    previewSource = compileComponentPreviewSource(request.currentEntity, moduleIds, moduleAliases)
  }

  const runtimeSources = [
    {
      originPath: request.currentEntity.kind === 'component' ? request.currentEntity.path : undefined,
      source: current.source
    },
    ...[...compiledComponents.values()].map((module) => ({
      originPath: module.path,
      source: module.source
    })),
    ...[...compiledDocuments.values()].map((module) => ({
      originPath: undefined,
      source: module.source
    })),
    ...(previewSource && request.currentEntity.kind === 'component'
      ? [{ originPath: request.currentEntity.path, source: previewSource }]
      : [])
  ]
  const runtimeDependencies = new Map<string, { originPath: string | undefined; request: ModuleRequest }>()
  for (const { originPath, source } of runtimeSources) {
    for (const request of collectPreviewRuntimeDependencies(source, originPath, (runtimeRequest) =>
      isRuntimeModuleSpecifier(runtimeRequest, moduleIds, moduleAliases)
    )) {
      runtimeDependencies.set(createPreviewModuleRequestKey(request), { originPath, request })
    }
  }

  for (const { originPath, request } of runtimeDependencies.values()) {
    const specifier = request.specifier
    const bundleResource = parseLiteWikiBundleResourceSpecifier(specifier)
    if (bundleResource?.bundle === 'components') {
      const directStyle = styleMap.get(bundleResource.resourceId)
      if (directStyle) {
        const compiledStyle = getCachedResource(
          cache,
          'style',
          bundleResource.resourceId,
          directStyle.type,
          directStyle.text,
          () => ({
            cacheKey: createPreviewCacheKey('style', bundleResource.resourceId, directStyle.type, directStyle.text),
            path: bundleResource.resourceId,
            source: (options.cssModuleServices ?? cssModuleServices).createRuntimeModuleSource(
              directStyle.text,
              bundleResource.resourceId
            )
          }),
          stats
        )
        compiledStyles.set(bundleResource.resourceId, compiledStyle)
        continue
      }
    }

    const stylePath = resolveLocalCssModuleFilePath(specifier, originPath)
    if (stylePath) {
      const style = styleMap.get(stylePath)
      if (!style) {
        throw createPreviewCompileError(`CSS module not found for import: ${stylePath}`, 'lite-wiki:preview-import', {
          translationKey: '@lite-wiki/preview:cssModuleNotFound',
          values: { path: stylePath }
        })
      }
      if (style.type !== 'text/css') {
        throw createPreviewCompileError(
          `Local CSS module is not a valid CSS file: ${stylePath}`,
          'lite-wiki:preview-import',
          {
            translationKey: '@lite-wiki/preview:cssModuleInvalidFile',
            values: { path: stylePath }
          }
        )
      }
      const compiledStyle = getCachedResource(
        cache,
        'style',
        stylePath,
        style.type,
        style.text,
        () => ({
          cacheKey: createPreviewCacheKey('style', stylePath, style.type, style.text),
          path: stylePath,
          source: (options.cssModuleServices ?? cssModuleServices).createRuntimeModuleSource(style.text, stylePath)
        }),
        stats
      )
      compiledStyles.set(stylePath, compiledStyle)
    }
  }

  return {
    cache: stats,
    components: Object.fromEntries(compiledComponents),
    current,
    diagnostics: [],
    documents: Object.fromEntries(compiledDocuments),
    previewSource,
    styles: Object.fromEntries(compiledStyles)
  }

  async function compileEntity(entity: PreviewCompileEntity): Promise<CompiledPreviewModule> {
    assertNotCancelled()
    const cacheKey = createPreviewCacheKey(entity.kind, entity.path, entity.contentType, entity.source)
    return getCachedModule(
      cache,
      cacheKey,
      entity.path,
      async () => {
        const source =
          entity.kind === 'component'
            ? compileComponentSource(entity, moduleIds, moduleAliases)
            : await compileDocumentSource(entity, moduleIds, moduleAliases)
        return {
          cacheKey,
          dependencies: collectEntityDependencies(source, entity.kind === 'component' ? entity.path : undefined),
          path: entity.path,
          source
        }
      },
      stats
    )
  }

  async function ensureDependencies(module: CompiledPreviewModule) {
    assertNotCancelled()
    await Promise.all(
      module.dependencies.map((dependency) =>
        dependency.bundle === 'documents'
          ? ensureCompiledDocument(dependency.path)
          : ensureCompiledComponent(dependency.path)
      )
    )
  }

  async function ensureCompiledDocument(path: string) {
    assertNotCancelled()
    if (documentStack.includes(path)) {
      const chain = [...documentStack, path].join(' -> ')
      throw createPreviewCompileError(
        `Cyclic document imports are not supported: ${chain}`,
        'lite-wiki:document-import',
        {
          translationKey: '@lite-wiki/preview:documentImportCycle',
          values: { chain }
        }
      )
    }

    const existing = compiledDocuments.get(path)
    if (existing) return existing

    const document = documentMap.get(path)
    if (!document) {
      throw createPreviewCompileError(`Document not found for import: ${path}`, 'lite-wiki:document-import', {
        translationKey: '@lite-wiki/preview:documentNotFound',
        values: { path }
      })
    }

    documentStack.push(path)
    try {
      const compiled = await compileEntity(document)
      compiledDocuments.set(path, compiled)
      await ensureDependencies(compiled)
      return compiled
    } finally {
      documentStack.pop()
    }
  }

  async function ensureCompiledComponent(path: string) {
    assertNotCancelled()
    if (componentStack.includes(path)) {
      const chain = [...componentStack, path].join(' -> ')
      throw createPreviewCompileError(
        `Cyclic component imports are not supported: ${chain}`,
        'lite-wiki:component-import',
        {
          translationKey: '@lite-wiki/preview:componentImportCycle',
          values: { chain }
        }
      )
    }

    const existing = compiledComponents.get(path)
    if (existing) return existing

    const component = componentMap.get(path)
    if (!component) {
      throw createPreviewCompileError(`Component not found for import: ${path}`, 'lite-wiki:component-import', {
        translationKey: '@lite-wiki/preview:componentNotFound',
        values: { path }
      })
    }

    componentStack.push(path)
    try {
      const compiled = await compileEntity(component)
      compiledComponents.set(path, compiled)
      await ensureDependencies(compiled)
      return compiled
    } finally {
      componentStack.pop()
    }
  }

  function assertNotCancelled() {
    if (options.isCancelled?.()) {
      // 取消错误被渲染层的 abort 检查吞掉，永不展示，不需要翻译信息。
      throw createPreviewCompileError('Preview compile cancelled.', 'lite-wiki:cancelled')
    }
  }
}

export function invalidatePreviewCompilerCache(cache: PreviewCompilerCache, paths: readonly string[]) {
  const pathSet = new Set(paths)
  for (const [key, module] of cache.modules) if (pathSet.has(module.path)) cache.modules.delete(key)
  for (const [key, resource] of cache.resources) if (pathSet.has(resource.path)) cache.resources.delete(key)
}

export function createPreviewCacheKey(kind: string, path: string, contentType: string, source: string): string {
  // 前缀是编译器版本标记；编译输出逻辑变化时递增，避免复用旧缓存条目。
  return `v1:${kind}:${path}:${contentType}:${hashString(source)}`
}

export function serializePreviewDiagnostic(error: unknown): PreviewDiagnostic {
  const record = isRecord(error) ? error : null
  const message = getString(record, 'message') ?? (error instanceof Error ? error.message : String(error))
  const diagnostic: PreviewDiagnostic = { message }
  for (const key of ['column', 'line'] as const) {
    const value = getNumber(record, key)
    if (value) diagnostic[key] = value
  }
  for (const key of [
    'hint',
    'origin',
    'reason',
    'title',
    'translationKey',
    'translationHintKey',
    'translationTitleKey'
  ] as const) {
    const value = getString(record, key)
    if (value !== undefined) diagnostic[key] = value
  }
  const values = getValues(record)
  if (values) diagnostic.values = values
  return diagnostic
}

async function getCachedModule(
  cache: PreviewCompilerCache,
  cacheKey: string,
  path: string,
  create: () => CompiledPreviewModule | Promise<CompiledPreviewModule>,
  stats: { hits: number; misses: number }
): Promise<CompiledPreviewModule> {
  const cached = cache.modules.get(cacheKey)
  if (cached) {
    stats.hits += 1
    return cached
  }

  stats.misses += 1
  const compiled = await create()
  setBoundedCacheValue(cache.modules, cache.maxEntries, cacheKey, compiled)
  for (const [key, entry] of cache.modules) if (entry.path === path && key !== cacheKey) cache.modules.delete(key)
  return compiled
}

function getCachedResource(
  cache: PreviewCompilerCache,
  kind: string,
  path: string,
  contentType: string,
  source: string,
  create: () => CompiledPreviewResource,
  stats: { hits: number; misses: number }
): CompiledPreviewResource {
  const cacheKey = createPreviewCacheKey(kind, path, contentType, source)
  const cached = cache.resources.get(cacheKey)
  if (cached) {
    stats.hits += 1
    return cached
  }

  stats.misses += 1
  const compiled = create()
  setBoundedCacheValue(cache.resources, cache.maxEntries, cacheKey, compiled)
  for (const [key, entry] of cache.resources) if (entry.path === path && key !== cacheKey) cache.resources.delete(key)
  return compiled
}

function setBoundedCacheValue<T>(cache: Map<string, T>, maxEntries: number, key: string, value: T) {
  cache.delete(key)
  cache.set(key, value)
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value
    if (oldestKey === undefined) break
    cache.delete(oldestKey)
  }
}

async function compileDocumentSource(
  entity: PreviewCompileEntity,
  moduleIds: ReadonlySet<string>,
  moduleAliases: ReadonlySet<string>
): Promise<string> {
  const source = await getPreviewCompilerDependencies().compileMdx(
    normalizeModuleAttributesForCompiler(normalizeLiteWikiImportAttributes(entity.source)),
    entity.contentType === 'text/markdown' ? 'md' : 'mdx'
  )
  const restoredSource = restoreModuleAttributesAfterCompiler(source)
  validateSupportedImports(restoredSource, 'lite-wiki:document-import', undefined, moduleIds, moduleAliases)
  return restoredSource
}

function compileComponentSource(
  entity: PreviewCompileEntity,
  moduleIds: ReadonlySet<string>,
  moduleAliases: ReadonlySet<string>
): string {
  const normalizedSource = normalizeModuleAttributesForCompiler(normalizeLiteWikiImportAttributes(entity.source))
  validateJsxModuleSource(normalizedSource)
  const source = restoreModuleAttributesAfterCompiler(
    transpileJsxModule(normalizedSource, {
      fileName: entity.path,
      typescript: entity.contentType === 'text/tsx'
    })
  )
  validateSupportedImports(source, 'lite-wiki:component-import', entity.path, moduleIds, moduleAliases)
  return source
}

function compileComponentPreviewSource(
  entity: PreviewCompileEntity,
  moduleIds: ReadonlySet<string>,
  moduleAliases: ReadonlySet<string>
): string {
  const previewSource = normalizeModuleAttributesForCompiler(
    normalizeLiteWikiImportAttributes(entity.previewSource ?? '')
  )
  validatePreviewModuleSource(previewSource)
  const source = restoreModuleAttributesAfterCompiler(
    transpileJsxModule(previewSource, {
      fileName: `${entity.path}.preview`,
      typescript: entity.contentType === 'text/tsx'
    })
  )
  validateSupportedImports(source, 'lite-wiki:component-preview', entity.path, moduleIds, moduleAliases)
  return source
}

function collectEntityDependencies(source: string, originPath: string | undefined): PreviewModuleDependency[] {
  const dependencies: PreviewModuleDependency[] = []
  for (const request of collectModuleRequests(source)) {
    const bundleResource = parseLiteWikiBundleResourceSpecifier(request.specifier)
    if (bundleResource !== null) {
      dependencies.push({ bundle: bundleResource.bundle, path: bundleResource.resourceId })
      continue
    }
    if (isRelativeImportSpecifier(request.specifier)) {
      const componentPath = resolveComponentDependencyPath(request.specifier, originPath)
      if (componentPath) dependencies.push({ bundle: 'components', path: componentPath })
    }
  }
  return dependencies
}

function validateSupportedImports(
  source: string,
  origin: string,
  originPath: string | undefined,
  moduleIds: ReadonlySet<string>,
  moduleAliases: ReadonlySet<string>
) {
  const dynamicImportPositions = collectDynamicImportDiagnostics(source)
  if (dynamicImportPositions.length > 0) {
    throw createPreviewCompileError(
      'Dynamic import must use a string literal, and import attributes must be static objects.',
      origin,
      { translationKey: '@lite-wiki/preview:dynamicImportNotStatic' }
    )
  }
  for (const request of iterateModuleRequests(source)) {
    if (!isSupportedSpecifier(request, originPath, moduleIds, moduleAliases)) {
      throw createPreviewCompileError(`Unsupported module import: ${request.specifier}`, origin, {
        translationKey: '@lite-wiki/preview:unsupportedImport',
        values: { specifier: request.specifier }
      })
    }
  }
}

function isSupportedSpecifier(
  request: ModuleRequest,
  originPath: string | undefined,
  moduleIds: ReadonlySet<string>,
  moduleAliases: ReadonlySet<string>
): boolean {
  const specifier = request.specifier
  return (
    parseLiteWikiBundleResourceSpecifier(specifier) !== null ||
    specifier === 'react' ||
    specifier === 'react/jsx-runtime' ||
    (isRelativeImportSpecifier(specifier) && resolveComponentDependencyPath(specifier, originPath) !== null) ||
    (isRelativeImportSpecifier(specifier) && resolveLocalCssModuleFilePath(specifier, originPath) !== null) ||
    isPreviewRuntimeModuleSpecifier(request, (runtimeRequest) =>
      isRuntimeModuleSpecifier(runtimeRequest, moduleIds, moduleAliases)
    ) ||
    request.attributes.type !== undefined
  )
}

function isRuntimeModuleSpecifier(
  request: ModuleRequest,
  moduleIds: ReadonlySet<string>,
  moduleAliases: ReadonlySet<string>
): boolean {
  if (request.specifier === 'react' || request.specifier === 'react/jsx-runtime') return true
  // 用户 API 由主线程桥接实际导出，不依赖源码或编译目标的文件后缀。
  if (request.specifier === '@lite-wiki/preview' || request.specifier === '@lite-wiki/preview/user') return true
  const publicRuntimeModuleId = resolvePublicRuntimeModuleId(request.specifier)
  if (publicRuntimeModuleId) return moduleIds.has(publicRuntimeModuleId)
  if (request.specifier.startsWith('$:/')) return moduleIds.has(request.specifier)
  return moduleAliases.has(request.specifier)
}

function validatePreviewModuleSource(source: string) {
  if (!hasDefaultExport(source)) {
    throw createPreviewCompileError(
      'Component preview module must explicitly use export default.',
      'lite-wiki:component-preview',
      {
        translationHintKey: '@lite-wiki/preview:componentPreviewDefaultExportRequiredHint',
        translationKey: '@lite-wiki/preview:componentPreviewDefaultExportRequiredMessage',
        translationTitleKey: '@lite-wiki/preview:componentPreviewDefaultExportRequiredTitle'
      }
    )
  }

  if (hasUnsupportedNamedExport(source)) {
    throw createPreviewCompileError(
      'Component preview module only supports import and export default.',
      'lite-wiki:component-preview',
      {
        translationHintKey: '@lite-wiki/preview:componentPreviewDefaultExportRequiredHint',
        translationKey: '@lite-wiki/preview:componentPreviewNamedExportUnsupportedMessage',
        translationTitleKey: '@lite-wiki/preview:componentPreviewDefaultExportRequiredTitle'
      }
    )
  }
}

function validateJsxModuleSource(source: string) {
  if (!hasDefaultExport(source)) {
    throw createPreviewCompileError(
      'JSX document must explicitly export a default component.',
      'lite-wiki:jsx-module',
      {
        translationHintKey: '@lite-wiki/preview:jsxDefaultExportRequiredHint',
        translationKey: '@lite-wiki/preview:jsxDefaultExportRequiredMessage',
        translationTitleKey: '@lite-wiki/preview:jsxDefaultExportRequiredTitle'
      }
    )
  }

  if (hasUnsupportedNamedExport(source)) {
    throw createPreviewCompileError('JSX document only supports import and export default.', 'lite-wiki:jsx-module', {
      translationHintKey: '@lite-wiki/preview:jsxDefaultExportRequiredHint',
      translationKey: '@lite-wiki/preview:jsxNamedExportUnsupportedMessage',
      translationTitleKey: '@lite-wiki/preview:jsxDefaultExportRequiredTitle'
    })
  }
}

function hasDefaultExport(source: string): boolean {
  return /(^|[\n\r;])\s*export\s+default\b/.test(source)
}

function hasUnsupportedNamedExport(source: string): boolean {
  return /(^|[\n\r;])\s*export\s+(?!default\b)/.test(source)
}

function createPreviewCompileError(
  message: string,
  origin: string,
  translation?: PreviewErrorTranslation
): Error & PreviewDiagnostic {
  const error = new Error(message) as Error & PreviewDiagnostic
  error.message = message
  error.origin = origin
  error.reason = message
  if (translation) Object.assign(error, translation)
  return error
}

function hashString(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object'
}

function getString(record: Record<string, unknown> | null, key: string): string | undefined {
  const value = record?.[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

function getNumber(record: Record<string, unknown> | null, key: string): number | undefined {
  const value = record?.[key]
  return typeof value === 'number' ? value : undefined
}

function getValues(record: Record<string, unknown> | null): PreviewDiagnosticValues | undefined {
  const value = record?.['values']
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const values: PreviewDiagnosticValues = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string' || typeof entry === 'number') values[key] = entry
  }
  return Object.keys(values).length > 0 ? values : undefined
}
