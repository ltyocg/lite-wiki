import {
  collectDynamicImportDiagnostics,
  collectModuleRequests,
  isRelativeImportSpecifier,
  type ModuleRequest,
  normalizeModuleAttributesForCompiler,
  parseComponentResourceId,
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath,
  restoreModuleAttributesAfterCompiler
} from '@lite-wiki/wiki-domain/helpers'
import {
  createPreviewResolverNameSet,
  normalizeImportResolverAttributes,
  parseResolverResourceSpecifier
} from './import-resolvers.ts'
import {
  collectPreviewRuntimeDependencies,
  createPreviewModuleRequestKey,
  isPreviewRuntimeModuleSpecifier
} from './preview-module-resolution.ts'
import { resolvePublicRuntimeModuleId } from './public-runtime-modules.ts'

/**
 * 编译请求的实体：contentType 决定交给哪个内容编译 handler，pool 表达实体属于哪个池
 * （documents 池由 resolver 按标题路径寻址，components 池是 preview 的原生处理）。
 * 分类是领域概念，编译层只认池与 contentType；具体编译实现由上层 handler 插件提供。
 */
export type PreviewCompileEntity = {
  contentType: string
  path: string
  pool: 'components' | 'documents'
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
  /** 依赖寻址的实体池。 */
  path: string
  pool: 'components' | 'documents'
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

/** 内容编译 handler 协议；具体类型实现（MDX/TSX/CSS 等）由插件声明 contentTypes 提供。 */
export type PreviewContentCompileOptions = {
  contentType: string
  path: string
  /** entity = 实体本体编译；preview = 组件 previewSource 编译（默认导出是预览配置）。 */
  purpose: 'entity' | 'preview'
  title: string
}

export type PreviewContentHandler = {
  compile(source: string, options: PreviewContentCompileOptions): string | Promise<string>
}

export type PreviewCompileRequest = {
  components: PreviewCompileEntity[]
  /** contentType -> 内容编译 handler 的 worker 模块 ResourceId；由 Preview 从插件 manifest 收集。 */
  contentHandlers: Readonly<Record<string, string>>
  currentEntity: PreviewCompileEntity
  documents: PreviewCompileEntity[]
  /** 已注册的 `with { resolver: '<name>' }` resolver 名称；由 Preview 从插件 manifest 收集并随请求传入。 */
  importResolvers: readonly string[]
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
  isCancelled?: () => boolean
  /** 按 ResourceId 加载内容编译 handler；Worker 与进程内测试共用同一机制。 */
  loadContentHandler?: (moduleId: string) => PreviewContentHandler | Promise<PreviewContentHandler>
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
  // postMessage 边界的防御性校验；非法 resolver 名称直接视为编程错误。
  const importResolverNames = createPreviewResolverNameSet(request.importResolvers)
  const stats = { hits: 0, misses: 0 }
  const componentMap = new Map<string, PreviewCompileEntity>()
  const documentMap = new Map<string, PreviewCompileEntity>()
  const styleMap = new Map<string, PreviewCompileResource>()
  const moduleIds = new Set(request.modules.map((module) => module.path))
  const moduleAliases = new Set(request.modules.flatMap((module) => (module.moduleAlias ? [module.moduleAlias] : [])))
  /** contentType -> 已解析的 handler；请求内复用。 */
  const resolvedHandlers = new Map<string, Promise<PreviewContentHandler>>()

  for (const component of request.components) componentMap.set(component.path, component)
  for (const document of request.documents) documentMap.set(document.path, document)
  for (const style of request.styles) styleMap.set(style.path, style)

  const compiledComponents = new Map<string, CompiledPreviewModule>()
  const compiledDocuments = new Map<string, CompiledPreviewModule>()
  const compiledStyles = new Map<string, CompiledPreviewResource>()
  const current = await compileEntity(request.currentEntity)
  const componentStack: string[] = []
  const documentStack: string[] = []
  const currentPool = request.currentEntity.pool

  if (currentPool === 'components') {
    compiledComponents.set(request.currentEntity.path, current)
  }

  if (currentPool === 'components') {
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
  if (currentPool === 'components' && (request.currentEntity.previewSource?.trim() ?? '') !== '') {
    previewSource = await compileEntitySource(request.currentEntity, 'preview')
  }

  const runtimeSources = [
    {
      originPath: currentPool === 'components' ? request.currentEntity.path : undefined,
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
    ...(previewSource && currentPool === 'components'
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
    const componentResource = parseComponentResourceId(specifier)
    if (componentResource?.kind === 'style') {
      const directStyle = styleMap.get(componentResource.path)
      if (directStyle) {
        const compiledStyle = await getCachedResource(
          cache,
          'style',
          componentResource.path,
          directStyle.type,
          directStyle.text,
          async () => ({
            cacheKey: createPreviewCacheKey('style', componentResource.path, directStyle.type, directStyle.text),
            path: componentResource.path,
            source: await compileStyleSource(directStyle.text, componentResource.path)
          }),
          stats
        )
        compiledStyles.set(componentResource.path, compiledStyle)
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
      const compiledStyle = await getCachedResource(
        cache,
        'style',
        stylePath,
        style.type,
        style.text,
        async () => ({
          cacheKey: createPreviewCacheKey('style', stylePath, style.type, style.text),
          path: stylePath,
          source: await compileStyleSource(style.text, stylePath)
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

  /** 请求内按 contentType 解析并缓存 handler；缺失或形状非法都是编程错误。 */
  function getHandler(contentType: string): Promise<PreviewContentHandler> {
    const existing = resolvedHandlers.get(contentType)
    if (existing) return existing

    const moduleId = request.contentHandlers[contentType]
    if (moduleId === undefined) {
      return Promise.reject(
        createPreviewCompileError(
          `No content handler is registered for content type: ${contentType}`,
          'lite-wiki:content-handler',
          {
            translationKey: '@lite-wiki/preview:contentHandlerMissing',
            values: { contentType }
          }
        )
      )
    }
    const pending = Promise.resolve(
      options.loadContentHandler?.(moduleId) ??
      Promise.reject(
        createPreviewCompileError('Preview compile has no content handler loader.', 'lite-wiki:content-handler', {
          translationKey: '@lite-wiki/preview:contentHandlerMissing',
          values: { contentType }
        })
      )
    ).then((handler) => {
      if (!handler || typeof handler.compile !== 'function') {
        throw createPreviewCompileError(
          `Content handler did not provide a valid runtime module: ${moduleId}`,
          'lite-wiki:content-handler',
          { translationKey: '@lite-wiki/preview:contentHandlerMissing', values: { contentType } }
        )
      }
      return handler
    })
    resolvedHandlers.set(contentType, pending)
    return pending
  }

  async function compileStyleSource(cssText: string, stylePath: string): Promise<string> {
    const handler = await getHandler('text/css')
    const source = await handler.compile(cssText, {
      contentType: 'text/css',
      path: stylePath,
      purpose: 'entity',
      title: stylePath
    })
    if (typeof source !== 'string') {
      throw createPreviewCompileError(
        `Content handler returned a non-string module source: ${stylePath}`,
        'lite-wiki:content-handler'
      )
    }
    return source
  }

  /**
   * 底座统一包裹 resolver 说明符改写与 import attributes 编解码：handler 只接收和输出
   * 纯 JS 模块源，不感知 wiki-domain 约定；输出后再做导入白名单校验。
   */
  async function compileEntitySource(entity: PreviewCompileEntity, purpose: 'entity' | 'preview'): Promise<string> {
    assertNotCancelled()
    const rawSource = purpose === 'preview' ? (entity.previewSource ?? '') : entity.source
    const normalizedSource = normalizeModuleAttributesForCompiler(
      normalizeImportResolverAttributes(rawSource, importResolverNames)
    )
    if (purpose === 'preview') {
      validatePreviewModuleSource(normalizedSource)
    }
    const handler = await getHandler(entity.contentType)
    const compiledSource = await handler.compile(normalizedSource, {
      contentType: entity.contentType,
      path: entity.path,
      purpose,
      title: entity.title
    })
    if (typeof compiledSource !== 'string') {
      throw createPreviewCompileError(
        `Content handler returned a non-string module source: ${entity.path}`,
        'lite-wiki:content-handler'
      )
    }
    const restoredSource = restoreModuleAttributesAfterCompiler(compiledSource)
    validateSupportedImports(
      restoredSource,
      purpose === 'preview'
        ? 'lite-wiki:component-preview'
        : entity.pool === 'documents'
          ? 'lite-wiki:document-import'
          : 'lite-wiki:component-import',
      entity.pool === 'components' ? entity.path : undefined,
      moduleIds,
      moduleAliases,
      importResolverNames
    )
    return restoredSource
  }

  async function compileEntity(entity: PreviewCompileEntity): Promise<CompiledPreviewModule> {
    assertNotCancelled()
    const cacheKey = createPreviewCacheKey(entity.pool, entity.path, entity.contentType, entity.source)
    return getCachedModule(
      cache,
      cacheKey,
      entity.path,
      async () => {
        const source = await compileEntitySource(entity, 'entity')
        return {
          cacheKey,
          dependencies: collectEntityDependencies(
            source,
            entity.pool === 'components' ? entity.path : undefined,
            importResolverNames
          ),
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
        dependency.pool === 'documents'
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

export function createPreviewCacheKey(category: string, path: string, contentType: string, source: string): string {
  // 前缀是编译器版本标记；编译输出逻辑变化时递增，避免复用旧缓存条目。
  return `v2:${category}:${path}:${contentType}:${hashString(source)}`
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

async function getCachedResource(
  cache: PreviewCompilerCache,
  category: string,
  path: string,
  contentType: string,
  source: string,
  create: () => CompiledPreviewResource | Promise<CompiledPreviewResource>,
  stats: { hits: number; misses: number }
): Promise<CompiledPreviewResource> {
  const cacheKey = createPreviewCacheKey(category, path, contentType, source)
  const cached = cache.resources.get(cacheKey)
  if (cached) {
    stats.hits += 1
    return cached
  }

  stats.misses += 1
  const compiled = await create()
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

function collectEntityDependencies(
  source: string,
  originPath: string | undefined,
  importResolverNames: ReadonlySet<string>
): PreviewModuleDependency[] {
  const dependencies: PreviewModuleDependency[] = []
  for (const request of collectModuleRequests(source)) {
    const resolverResource = parseResolverResourceSpecifier(request.specifier)
    if (resolverResource !== null) {
      if (importResolverNames.has(resolverResource.name)) {
        dependencies.push({ path: resolverResource.resourceId, pool: 'documents' })
      }
      continue
    }
    const componentResource = parseComponentResourceId(request.specifier)
    if (componentResource?.kind === 'component') {
      dependencies.push({ path: componentResource.path, pool: 'components' })
      continue
    }
    if (isRelativeImportSpecifier(request.specifier)) {
      const componentPath = resolveComponentDependencyPath(request.specifier, originPath)
      if (componentPath) dependencies.push({ path: componentPath, pool: 'components' })
    }
  }
  return dependencies
}

function validateSupportedImports(
  source: string,
  origin: string,
  originPath: string | undefined,
  moduleIds: ReadonlySet<string>,
  moduleAliases: ReadonlySet<string>,
  importResolverNames: ReadonlySet<string>
) {
  const dynamicImportPositions = collectDynamicImportDiagnostics(source)
  if (dynamicImportPositions.length > 0) {
    throw createPreviewCompileError(
      'Dynamic import must use a string literal, and import attributes must be static objects.',
      origin,
      { translationKey: '@lite-wiki/preview:dynamicImportNotStatic' }
    )
  }
  for (const request of collectModuleRequests(source)) {
    if (!isSupportedSpecifier(request, originPath, moduleIds, moduleAliases, importResolverNames)) {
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
  moduleAliases: ReadonlySet<string>,
  importResolverNames: ReadonlySet<string>
): boolean {
  const specifier = request.specifier
  const resolverResource = parseResolverResourceSpecifier(specifier)
  return (
    (resolverResource !== null && importResolverNames.has(resolverResource.name)) ||
    parseComponentResourceId(specifier) !== null ||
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
