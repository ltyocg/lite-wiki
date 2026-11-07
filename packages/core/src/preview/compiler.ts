import { collectDynamicImportDiagnostics, collectModuleRequests, type ModuleRequest } from '@lite-wiki/runtime'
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
 * 其余寻址规则由领域插件声明的依赖解析模块提供；编译层不持有实体分类。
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
  /** contentType -> 内容编译 handler 的 worker 模块 ResourceId；由编译底座从插件 manifest 收集。 */
  contentHandlers: Readonly<Record<string, string>>
  currentEntity: PreviewCompileEntity
  /** 依赖解析 worker 模块 ResourceId；由编译底座从插件 manifest 收集。 */
  dependencyResolver: string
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
  const poolStacks = new Map<string, string[]>()
  const compiledStyles = new Map<string, CompiledPreviewResource>()

  const current = await compileEntity(request.currentEntity)
  putCompiledModule(request.currentEntity.pool, current)
  pushPoolPath(request.currentEntity.pool, request.currentEntity.path)
  try {
    await ensureDependencies(current)
  } finally {
    popPoolPath(request.currentEntity.pool)
  }

  let previewSource: string | null = null
  if ((request.currentEntity.previewSource?.trim() ?? '') !== '') {
    previewSource = await compileEntitySource(request.currentEntity, 'preview')
  }

  const resolver = await getResolver()
  const stylePaths = new Set<string>()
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
        translationKey: '@lite-wiki/workspace-ui:cssModuleNotFound',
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
            translationKey: '@lite-wiki/workspace-ui:contentHandlerMissing',
            values: { contentType }
          }
        )
      )
    }
    const pending = Promise.resolve(
      options.loadContentHandler?.(moduleId) ??
        Promise.reject(
          createPreviewCompileError('Preview compile has no content handler loader.', 'lite-wiki:content-handler', {
            translationKey: '@lite-wiki/workspace-ui:contentHandlerMissing',
            values: { contentType }
          })
        )
    ).then((handler) => {
      if (!handler || typeof handler.compile !== 'function') {
        throw createPreviewCompileError(
          `Content handler did not provide a valid runtime module: ${moduleId}`,
          'lite-wiki:content-handler',
          { translationKey: '@lite-wiki/workspace-ui:contentHandlerMissing', values: { contentType } }
        )
      }
      return handler
    })
    resolvedHandlers.set(contentType, pending)
    return pending
  }

  /** 请求内解析一次依赖解析模块；缺失或形状非法都是编程错误。 */
  function getResolver(): Promise<PreviewDependencyResolver> {
    if (resolvedResolver) return resolvedResolver
    const moduleId = request.dependencyResolver
    const pending = Promise.resolve(
      options.loadDependencyResolver?.(moduleId) ??
        Promise.reject(
          createPreviewCompileError('Preview compile has no dependency resolver loader.', 'lite-wiki:preview-import', {
            translationKey: '@lite-wiki/workspace-ui:dependencyResolverMissing'
          })
        )
    ).then((resolver) => {
      if (!resolver || typeof resolver.resolveDependency !== 'function') {
        throw createPreviewCompileError(
          `Dependency resolver did not provide a valid runtime module: ${moduleId}`,
          'lite-wiki:preview-import',
          { translationKey: '@lite-wiki/workspace-ui:dependencyResolverMissing' }
        )
      }
      return resolver
    })
    resolvedResolver = pending
    return pending
  }

  async function compileStyleSource(cssText: string, stylePath: string, contentType: string): Promise<string> {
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
      purpose === 'preview' ? 'lite-wiki:component-preview' : 'lite-wiki:preview-import',
      { path: entity.path, pool: entity.pool },
      await getResolver(),
      moduleIds,
      moduleAliases,
      hostModules,
      importResolverNames
    )
    return restoredSource
  }

  async function compileEntity(entity: PreviewCompileEntity): Promise<CompiledPreviewModule> {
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

  async function ensureDependencies(module: CompiledPreviewModule) {
    assertNotCancelled()
    await Promise.all(module.dependencies.map((dependency) => ensureCompiledEntity(dependency.pool, dependency.path)))
  }

  async function ensureCompiledEntity(pool: string, path: string): Promise<CompiledPreviewModule> {
    assertNotCancelled()
    const stack = poolStacks.get(pool) ?? []
    if (stack.includes(path)) {
      const chain = [...stack, path].join(' -> ')
      throw createPreviewCompileError(
        `Cyclic imports are not supported in pool ${pool}: ${chain}`,
        'lite-wiki:preview-import',
        {
          translationKey: '@lite-wiki/workspace-ui:poolImportCycle',
          values: { chain, pool }
        }
      )
    }

    const existing = compiledPools.get(pool)?.get(path)
    if (existing) return existing

    const entity = poolEntities.get(pool)?.get(path)
    if (!entity) {
      throw createPreviewCompileError(
        `Entity not found for import in pool ${pool}: ${path}`,
        'lite-wiki:preview-import',
        {
          translationKey: '@lite-wiki/workspace-ui:poolEntityNotFound',
          values: { path, pool }
        }
      )
    }

    poolStacks.set(pool, stack)
    stack.push(path)
    try {
      const compiled = await compileEntity(entity)
      putCompiledModule(pool, compiled)
      await ensureDependencies(compiled)
      return compiled
    } finally {
      stack.pop()
    }
  }

  function putCompiledModule(pool: string, module: CompiledPreviewModule) {
    const modules = compiledPools.get(pool) ?? new Map<string, CompiledPreviewModule>()
    modules.set(module.path, module)
    compiledPools.set(pool, modules)
  }

  function pushPoolPath(pool: string, path: string) {
    const stack = poolStacks.get(pool) ?? []
    poolStacks.set(pool, stack)
    stack.push(path)
  }

  function popPoolPath(pool: string) {
    poolStacks.get(pool)?.pop()
  }

  function collectStylePaths(
    source: string,
    origin: PreviewDependencyOrigin,
    resolver: PreviewDependencyResolver
  ): Set<string> {
    for (const request of collectModuleRequests(source)) {
      const rule = resolver.resolveDependency(request.specifier, origin)
      if (rule?.kind === 'style') stylePaths.add(rule.path)
    }
    return stylePaths
  }

  function assertNotCancelled() {
    if (options.isCancelled?.()) {
      // 取消错误被渲染层的 abort 检查吞掉，永不展示，不需要翻译信息。
      throw createPreviewCompileError('Preview compile cancelled.', 'lite-wiki:cancelled')
    }
  }
}

function createPreviewCacheKey(category: string, path: string, contentType: string, source: string): string {
  // 前缀是编译器版本标记；编译输出逻辑变化时递增，避免复用旧缓存条目。
  return `v3:${category}:${path}:${contentType}:${hashString(source)}`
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
  resolver: PreviewDependencyResolver,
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
    const rule = resolver.resolveDependency(request.specifier, origin)
    if (rule?.kind === 'module') dependencies.push({ path: rule.path, pool: rule.pool })
  }
  return dependencies
}

function validateSupportedImports(
  source: string,
  origin: string,
  dependencyOrigin: PreviewDependencyOrigin,
  resolver: PreviewDependencyResolver,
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
      { translationKey: '@lite-wiki/workspace-ui:dynamicImportNotStatic' }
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
        translationKey: '@lite-wiki/workspace-ui:unsupportedImport',
        values: { specifier: request.specifier }
      })
    }
  }
}

function isSupportedSpecifier(
  request: ModuleRequest,
  dependencyOrigin: PreviewDependencyOrigin,
  resolver: PreviewDependencyResolver,
  moduleIds: ReadonlySet<string>,
  moduleAliases: ReadonlySet<string>,
  hostModules: ReadonlySet<string>,
  importResolverNames: ReadonlySet<string>
): boolean {
  const specifier = request.specifier
  const resolverResource = parseResolverResourceSpecifier(specifier)
  return (
    (resolverResource !== null && importResolverNames.has(resolverResource.name)) ||
    resolver.resolveDependency(specifier, dependencyOrigin) !== null ||
    hostModules.has(specifier) ||
    request.attributes.type !== undefined ||
    isRuntimeModuleSpecifier(request, moduleIds, moduleAliases)
  )
}

function isRuntimeModuleSpecifier(
  request: ModuleRequest,
  moduleIds: ReadonlySet<string>,
  moduleAliases: ReadonlySet<string>
): boolean {
  if (request.specifier.startsWith('$:/')) return moduleIds.has(request.specifier)
  // 调用方桥接的模块与依赖别名由主线程解析，不依赖源码或编译目标的文件后缀。
  return moduleAliases.has(request.specifier)
}

function validatePreviewModuleSource(source: string) {
  if (!hasDefaultExport(source)) {
    throw createPreviewCompileError(
      'Component preview module must explicitly use export default.',
      'lite-wiki:component-preview',
      {
        translationHintKey: '@lite-wiki/workspace-ui:componentPreviewDefaultExportRequiredHint',
        translationKey: '@lite-wiki/workspace-ui:componentPreviewDefaultExportRequiredMessage',
        translationTitleKey: '@lite-wiki/workspace-ui:componentPreviewDefaultExportRequiredTitle'
      }
    )
  }

  if (hasUnsupportedNamedExport(source)) {
    throw createPreviewCompileError(
      'Component preview module only supports import and export default.',
      'lite-wiki:component-preview',
      {
        translationHintKey: '@lite-wiki/workspace-ui:componentPreviewDefaultExportRequiredHint',
        translationKey: '@lite-wiki/workspace-ui:componentPreviewNamedExportUnsupportedMessage',
        translationTitleKey: '@lite-wiki/workspace-ui:componentPreviewDefaultExportRequiredTitle'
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
