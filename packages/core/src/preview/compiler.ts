import {
  collectDynamicImportDiagnostics,
  collectModuleRequests,
  isJavaScriptMimeType,
  type ModuleRequest
} from '@lite-wiki/runtime'
import {
  createPreviewResolverNameSet,
  normalizeImportResolverAttributes,
  normalizeModuleAttributesForCompiler,
  parseResolverResourceSpecifier,
  restoreModuleAttributesAfterCompiler
} from './imports.ts'

/**
 * 编译请求的实体：contentType 决定交给哪个内容编译 handler，pool 表达实体属于哪个池。
 * 池名是纯数据：resolver 说明符（`with { resolver: '<name>' }`）以 resolver 名称寻址同名池，
 * Runtime 资源按标准导入寻址；额外的领域寻址可由插件提供，编译层不持有实体分类。
 */
export type PreviewCompileEntity = {
  contentType: string
  path: string
  pool: string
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
  pool: string
}

export type CompiledPreviewModule = {
  cacheKey: string
  dependencies: PreviewModuleDependency[]
  path: string
  pool: string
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
  current: CompiledPreviewModule
  /** 各实体池的编译产物；键为池名。 */
  pools: Record<string, Record<string, CompiledPreviewModule>>
  previewSource: string | null
  styles: Record<string, CompiledPreviewResource>
}

/** 内容编译 handler 协议；扩展类型（MDX/TSX/CSS Modules 等）由插件声明 contentTypes 提供。 */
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

/** 依赖解析发起方的实体定位；resolver 据此决定相对导入等寻址语义。 */
export type PreviewDependencyOrigin = {
  path: string
  pool: string
}

/** 依赖解析模块的返回：module 路由到实体池，style 路由到样式表集合。 */
export type PreviewDependencyRule = { kind: 'module'; path: string; pool: string } | { kind: 'style'; path: string }

/** 依赖解析协议；由领域插件声明 dependencyResolver 提供，在 Worker 内按模块加载。 */
export type PreviewDependencyResolver = {
  resolveDependency(specifier: string, origin: PreviewDependencyOrigin | undefined): PreviewDependencyRule | null
}

export type PreviewCompileRequest = {
  /** 扩展内容类型 -> 内容编译 handler 的 worker 模块 ResourceId；从插件 manifest 收集。 */
  contentHandlers?: Readonly<Record<string, string>>
  currentEntity: PreviewCompileEntity
  /** 可选的领域依赖解析模块 ResourceId；Runtime 内置导入不依赖此模块。 */
  dependencyResolver?: string
  /** 调用方在主线程桥接的模块说明符（React、用户 API 等）；白名单直接放行。 */
  hostModules: readonly string[]
  /** 已注册的 `with { resolver: '<name>' }` resolver 名称；名称即同名实体池的寻址方式。 */
  importResolvers: readonly string[]
  modules: PreviewCompileResource[]
  /** 池名 -> 实体列表；由调用方按领域约定组装。 */
  pools: Readonly<Record<string, PreviewCompileEntity[]>>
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
  /** 按 ResourceId 加载依赖解析模块；Worker 与进程内测试共用同一机制。 */
  loadDependencyResolver?: (moduleId: string) => PreviewDependencyResolver | Promise<PreviewDependencyResolver>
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
  const poolEntities = new Map<string, Map<string, PreviewCompileEntity>>()
  for (const [pool, entities] of Object.entries(request.pools)) {
    poolEntities.set(pool, new Map(entities.map((entity) => [entity.path, entity])))
  }
  const styleMap = new Map(request.styles.map((style) => [style.path, style]))
  const moduleIds = new Set(request.modules.map((module) => module.path))
  const moduleAliases = new Set(request.modules.flatMap((module) => (module.moduleAlias ? [module.moduleAlias] : [])))
  const hostModules = new Set(request.hostModules)
  /** contentType -> 已解析的 handler；请求内复用。 */
  const resolvedHandlers = new Map<string, Promise<PreviewContentHandler>>()
  let resolvedResolver: Promise<PreviewDependencyResolver> | null = null

  const compiledPools = new Map<string, Map<string, CompiledPreviewModule>>()
  const compiledStyles = new Map<string, CompiledPreviewResource>()
  const stylePaths = new Set<string>()

  /** 请求内按 contentType 解析并缓存 handler；缺失或形状非法都是编程错误。 */
  const getHandler = (contentType: string): Promise<PreviewContentHandler> => {
    const existing = resolvedHandlers.get(contentType)
    if (existing) return existing

    const moduleId = request.contentHandlers?.[contentType]
    if (moduleId === undefined) {
      return Promise.reject(
        createPreviewCompileError(
          `No content handler is registered for content type: ${contentType}`,
          'lite-wiki:content-handler',
          {
            translationKey: '@lite-wiki/core:contentHandlerMissing',
            values: { contentType }
          }
        )
      )
    }
    const pending = Promise.resolve(
      options.loadContentHandler?.(moduleId) ??
        Promise.reject(
          createPreviewCompileError('Preview compile has no content handler loader.', 'lite-wiki:content-handler', {
            translationKey: '@lite-wiki/core:contentHandlerMissing',
            values: { contentType }
          })
        )
    ).then((handler) => {
      if (!handler || typeof handler.compile !== 'function') {
        throw createPreviewCompileError(
          `Content handler did not provide a valid runtime module: ${moduleId}`,
          'lite-wiki:content-handler',
          { translationKey: '@lite-wiki/core:contentHandlerMissing', values: { contentType } }
        )
      }
      return handler
    })
    resolvedHandlers.set(contentType, pending)
    return pending
  }

  /** 可选的领域解析模块在请求内只加载一次。 */
  const getResolver = (): Promise<PreviewDependencyResolver | null> => {
    if (resolvedResolver) return resolvedResolver
    const moduleId = request.dependencyResolver
    if (moduleId === undefined) return Promise.resolve(null)
    const pending = Promise.resolve(
      options.loadDependencyResolver?.(moduleId) ??
        Promise.reject(
          createPreviewCompileError('Preview compile has no dependency resolver loader.', 'lite-wiki:preview-import', {
            translationKey: '@lite-wiki/core:dependencyResolverMissing'
          })
        )
    ).then((resolver) => {
      if (!resolver || typeof resolver.resolveDependency !== 'function') {
        throw createPreviewCompileError(
          `Dependency resolver did not provide a valid runtime module: ${moduleId}`,
          'lite-wiki:preview-import',
          { translationKey: '@lite-wiki/core:dependencyResolverMissing' }
        )
      }
      return resolver
    })
    resolvedResolver = pending
    return pending
  }

  const compileStyleSource = async (cssText: string, stylePath: string, contentType: string): Promise<string> => {
    const handler = await getHandler(contentType)
    const source = await handler.compile(cssText, {
      contentType,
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
   * 纯 JS 模块源，不感知领域约定；输出后再做导入白名单校验。
   */
  const compileEntitySource = async (entity: PreviewCompileEntity, purpose: 'entity' | 'preview'): Promise<string> => {
    assertNotCancelled()
    const rawSource = purpose === 'preview' ? (entity.previewSource ?? '') : entity.source
    if (purpose === 'entity' && entity.contentType === 'text/plain') {
      return `export default ${JSON.stringify(rawSource)};`
    }
    let source = normalizeImportResolverAttributes(rawSource, importResolverNames)
    if (purpose === 'preview') validatePreviewModuleSource(source)
    if (!isJavaScriptMimeType(entity.contentType)) {
      const handler = await getHandler(entity.contentType)
      const compiledSource = await handler.compile(normalizeModuleAttributesForCompiler(source), {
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
      source = restoreModuleAttributesAfterCompiler(compiledSource)
    }
    validateSupportedImports(
      source,
      purpose === 'preview' ? 'lite-wiki:component-preview' : 'lite-wiki:preview-import',
      { path: entity.path, pool: entity.pool },
      await getResolver(),
      moduleIds,
      moduleAliases,
      hostModules,
      importResolverNames
    )
    return source
  }

  const compileEntity = async (entity: PreviewCompileEntity): Promise<CompiledPreviewModule> => {
    assertNotCancelled()
    const cacheKey = createPreviewCacheKey(entity.pool, entity.path, entity.contentType, entity.source)
    return getCachedEntry(
      cache.modules,
      cache.maxEntries,
      cacheKey,
      async () => {
        const source = await compileEntitySource(entity, 'entity')
        return {
          cacheKey,
          dependencies: collectEntityDependencies(
            source,
            { path: entity.path, pool: entity.pool },
            await getResolver(),
            importResolverNames
          ),
          path: entity.path,
          pool: entity.pool,
          source
        }
      },
      stats,
      (entry) => entry.pool === entity.pool && entry.path === entity.path
    )
  }

  const ensureDependencies = async (module: CompiledPreviewModule, ancestors: PreviewModuleDependency[]) => {
    assertNotCancelled()
    const trail = [...ancestors, { path: module.path, pool: module.pool }]
    for (const dependency of module.dependencies) await ensureCompiledEntity(dependency, trail)
  }

  const ensureCompiledEntity = async (
    { pool, path }: PreviewModuleDependency,
    ancestors: PreviewModuleDependency[]
  ) => {
    assertNotCancelled()
    if (ancestors.some((entry) => entry.pool === pool && entry.path === path)) {
      const chain = [...ancestors.map((entry) => entry.path), path].join(' -> ')
      throw createPreviewCompileError(
        `Cyclic imports are not supported in pool ${pool}: ${chain}`,
        'lite-wiki:preview-import',
        {
          translationKey: '@lite-wiki/core:poolImportCycle',
          values: { chain, pool }
        }
      )
    }

    if (compiledPools.get(pool)?.has(path)) return

    const entity = poolEntities.get(pool)?.get(path)
    if (!entity) {
      throw createPreviewCompileError(
        `Entity not found for import in pool ${pool}: ${path}`,
        'lite-wiki:preview-import',
        {
          translationKey: '@lite-wiki/core:poolEntityNotFound',
          values: { path, pool }
        }
      )
    }

    const compiled = await compileEntity(entity)
    putCompiledModule(pool, compiled)
    await ensureDependencies(compiled, ancestors)
  }

  const putCompiledModule = (pool: string, module: CompiledPreviewModule) => {
    const modules = compiledPools.get(pool) ?? new Map<string, CompiledPreviewModule>()
    modules.set(module.path, module)
    compiledPools.set(pool, modules)
  }

  const collectStylePaths = (
    source: string,
    origin: PreviewDependencyOrigin,
    resolver: PreviewDependencyResolver | null
  ): Set<string> => {
    for (const request of collectModuleRequests(source)) {
      const rule = resolveExtendedDependency(request, origin, resolver)
      if (rule?.kind === 'style') stylePaths.add(rule.path)
    }
    return stylePaths
  }

  const assertNotCancelled = () => {
    if (options.isCancelled?.()) {
      // 取消错误被渲染层的 abort 检查吞掉，永不展示，不需要翻译信息。
      throw createPreviewCompileError('Preview compile cancelled.', 'lite-wiki:cancelled')
    }
  }

  const current = await compileEntity(request.currentEntity)
  putCompiledModule(request.currentEntity.pool, current)
  await ensureDependencies(current, [])

  const resolver = await getResolver()
  let previewSource: string | null = null
  if ((request.currentEntity.previewSource?.trim() ?? '') !== '') {
    previewSource = await compileEntitySource(request.currentEntity, 'preview')
    for (const dependency of collectEntityDependencies(previewSource, current, resolver, importResolverNames)) {
      await ensureCompiledEntity(dependency, [])
    }
  }

  for (const [pool, modules] of compiledPools) {
    for (const module of modules.values()) collectStylePaths(module.source, { path: module.path, pool }, resolver)
  }
  if (previewSource !== null) {
    collectStylePaths(previewSource, { path: request.currentEntity.path, pool: request.currentEntity.pool }, resolver)
  }
  for (const stylePath of stylePaths) {
    const style = styleMap.get(stylePath)
    if (!style) {
      throw createPreviewCompileError(`CSS module not found for import: ${stylePath}`, 'lite-wiki:preview-import', {
        translationKey: '@lite-wiki/core:cssModuleNotFound',
        values: { path: stylePath }
      })
    }
    const styleCacheKey = createPreviewCacheKey('style', stylePath, style.type, style.text)
    const compiledStyle = await getCachedEntry(
      cache.resources,
      cache.maxEntries,
      styleCacheKey,
      async () => ({
        cacheKey: styleCacheKey,
        path: stylePath,
        source: await compileStyleSource(style.text, stylePath, style.type)
      }),
      stats,
      (entry) => entry.path === stylePath
    )
    compiledStyles.set(stylePath, compiledStyle)
  }

  return {
    cache: stats,
    current,
    pools: Object.fromEntries([...compiledPools].map(([pool, modules]) => [pool, Object.fromEntries(modules)])),
    previewSource,
    styles: Object.fromEntries(compiledStyles)
  }
}

function createPreviewCacheKey(category: string, path: string, contentType: string, source: string): string {
  // 前缀是编译器版本标记；编译输出逻辑变化时递增，避免复用旧缓存条目。
  return `v4:${category}:${path}:${contentType}:${hashString(source)}`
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

/** 模块与样式表共用的缓存读取：命中计数，未命中编译后写入并逐出同实体的旧版本条目。 */
async function getCachedEntry<T>(
  cacheMap: Map<string, T>,
  maxEntries: number,
  cacheKey: string,
  create: () => T | Promise<T>,
  stats: { hits: number; misses: number },
  isStale: (entry: T) => boolean
): Promise<T> {
  const cached = cacheMap.get(cacheKey)
  if (cached) {
    stats.hits += 1
    return cached
  }

  stats.misses += 1
  const compiled = await create()
  setBoundedCacheValue(cacheMap, maxEntries, cacheKey, compiled)
  for (const [key, entry] of cacheMap) if (key !== cacheKey && isStale(entry)) cacheMap.delete(key)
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
  origin: PreviewDependencyOrigin,
  resolver: PreviewDependencyResolver | null,
  importResolverNames: ReadonlySet<string>
): PreviewModuleDependency[] {
  const dependencies: PreviewModuleDependency[] = []
  for (const request of collectModuleRequests(source)) {
    const resolverResource = parseResolverResourceSpecifier(request.specifier)
    if (resolverResource !== null) {
      if (importResolverNames.has(resolverResource.name)) {
        dependencies.push({ path: resolverResource.resourceId, pool: resolverResource.name })
      }
      continue
    }
    const rule = resolveExtendedDependency(request, origin, resolver)
    if (rule?.kind === 'module') dependencies.push({ path: rule.path, pool: rule.pool })
  }
  return dependencies
}

function resolveExtendedDependency(
  request: ModuleRequest,
  origin: PreviewDependencyOrigin,
  resolver: PreviewDependencyResolver | null
): PreviewDependencyRule | null {
  return request.attributes.type === undefined ? (resolver?.resolveDependency(request.specifier, origin) ?? null) : null
}

function validateSupportedImports(
  source: string,
  origin: string,
  dependencyOrigin: PreviewDependencyOrigin,
  resolver: PreviewDependencyResolver | null,
  moduleIds: ReadonlySet<string>,
  moduleAliases: ReadonlySet<string>,
  hostModules: ReadonlySet<string>,
  importResolverNames: ReadonlySet<string>
) {
  const dynamicImportPositions = collectDynamicImportDiagnostics(source)
  if (dynamicImportPositions.length > 0) {
    throw createPreviewCompileError(
      'Dynamic import must use a string literal, and import attributes must be static objects.',
      origin,
      { translationKey: '@lite-wiki/core:dynamicImportNotStatic' }
    )
  }
  for (const request of collectModuleRequests(source)) {
    if (
      !isSupportedSpecifier(
        request,
        dependencyOrigin,
        resolver,
        moduleIds,
        moduleAliases,
        hostModules,
        importResolverNames
      )
    ) {
      throw createPreviewCompileError(`Unsupported module import: ${request.specifier}`, origin, {
        translationKey: '@lite-wiki/core:unsupportedImport',
        values: { specifier: request.specifier }
      })
    }
  }
}

function isSupportedSpecifier(
  request: ModuleRequest,
  dependencyOrigin: PreviewDependencyOrigin,
  resolver: PreviewDependencyResolver | null,
  moduleIds: ReadonlySet<string>,
  moduleAliases: ReadonlySet<string>,
  hostModules: ReadonlySet<string>,
  importResolverNames: ReadonlySet<string>
): boolean {
  const specifier = request.specifier
  const resolverResource = parseResolverResourceSpecifier(specifier)
  return (
    (resolverResource !== null && importResolverNames.has(resolverResource.name)) ||
    hostModules.has(specifier) ||
    request.attributes.type !== undefined ||
    isRuntimeModuleSpecifier(specifier, moduleIds, moduleAliases) ||
    resolveExtendedDependency(request, dependencyOrigin, resolver) !== null
  )
}

function isRuntimeModuleSpecifier(
  specifier: string,
  moduleIds: ReadonlySet<string>,
  moduleAliases: ReadonlySet<string>
): boolean {
  if (specifier.startsWith('$:/')) return moduleIds.has(specifier)
  // 相对资源和别名由主线程按实际模块目录解析；Worker 不推断最终挂载地址。
  return specifier.startsWith('./') || specifier.startsWith('../') || moduleAliases.has(specifier)
}

function validatePreviewModuleSource(source: string) {
  if (!/(^|[\n\r;])\s*export\s+default\b/.test(source)) {
    throw createPreviewCompileError(
      'Component preview module must explicitly use export default.',
      'lite-wiki:component-preview',
      {
        translationHintKey: '@lite-wiki/core:componentPreviewDefaultExportRequiredHint',
        translationKey: '@lite-wiki/core:componentPreviewDefaultExportRequiredMessage',
        translationTitleKey: '@lite-wiki/core:componentPreviewDefaultExportRequiredTitle'
      }
    )
  }

  if (/(^|[\n\r;])\s*export\s+(?!default\b)/.test(source)) {
    throw createPreviewCompileError(
      'Component preview module only supports import and export default.',
      'lite-wiki:component-preview',
      {
        translationHintKey: '@lite-wiki/core:componentPreviewDefaultExportRequiredHint',
        translationKey: '@lite-wiki/core:componentPreviewNamedExportUnsupportedMessage',
        translationTitleKey: '@lite-wiki/core:componentPreviewDefaultExportRequiredTitle'
      }
    )
  }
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
