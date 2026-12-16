import {
  assertPluginContentModules,
  type ContentModule,
  type ContentModuleCompiler,
  type ContentModuleReference,
  type ContentModuleRequest,
  type ContentModuleSourceRequest,
  type PluginContentModules
} from '@lite-wiki/core/content-modules'
import {
  analyzeTopLevelModuleExports,
  collectDynamicImportDiagnostics,
  isJavaScriptMimeType,
  rewriteModuleRequests,
  runtimeResolverAttributeKey
} from '@lite-wiki/runtime'
import { normalizeModuleAttributesForCompiler, restoreModuleAttributesAfterCompiler } from './imports.ts'

export type ContentDiagnosticValues = Record<string, string | number>

/** 抛错点声明的翻译信息；key 由文案归属插件自己提供，显示侧直接使用。 */
export type ContentErrorTranslation = {
  translationHintKey?: string
  translationKey: string
  translationTitleKey?: string
  values?: ContentDiagnosticValues
}

export type ContentDiagnostic = {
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
  values?: ContentDiagnosticValues
}

export type CompiledContentModule = {
  id: string
  dependencies: readonly string[]
  source: string
}

export type ContentCompileResult = {
  cache: { hits: number; misses: number }
  current: string
  modules: Readonly<Record<string, CompiledContentModule>>
  previewSource: string | null
}

/** 调用方只选择入口、提供各内容模块提供方自己的快照，并声明主线程可用的外部模块。 */
export type ContentRequest = {
  entry: ContentModuleReference
  snapshots?: Readonly<Record<string, unknown>>
  previewSource?: string
  hostModules: readonly string[]
}

export type ContentCompileRequest = ContentRequest & {
  contentModules: Readonly<Record<string, string>>
  runtimeModules: readonly string[]
  runtimeAliases: readonly string[]
}

export type ContentCompilerCache = {
  /** 只缓存转译，不能缓存解析结果；寻址可能随快照变化而变化。 */
  sources: Map<string, { key: string; rawSource: string; compiler: ContentModuleCompiler | null; source: string }>
  maxEntries: number
}

export type ContentCompilerOptions = {
  cache?: ContentCompilerCache
  isCancelled?: () => boolean
  /** 模块默认导出在载入后校验；加载器可异步。 */
  loadContentModules?: (moduleId: string) => unknown
}

type ProvidedContentModule = { provider: string; module: ContentModule }

export function createContentCompilerCache(maxEntries = 128): ContentCompilerCache {
  return { sources: new Map(), maxEntries }
}

export async function compileContentRequest(
  request: ContentCompileRequest,
  options: ContentCompilerOptions = {}
): Promise<ContentCompileResult> {
  const cache = options.cache ?? createContentCompilerCache()
  const stats = { hits: 0, misses: 0 }
  const moduleIds = new Set(request.runtimeModules)
  const moduleAliases = new Set([...request.runtimeAliases, ...request.hostModules])
  const compilers = new Map<string, ContentModuleCompiler>()
  const providers = new Map<string, PluginContentModules>()
  const modules = new Map<string, CompiledContentModule>()
  const owners = new Map<string, string>()
  const assertNotCancelled = () => {
    if (options.isCancelled?.()) throw createContentCompileError('Content compile cancelled.', 'lite-wiki:cancelled')
  }

  assertNotCancelled()
  for (const [provider, moduleId] of Object.entries(request.contentModules)) {
    if (!options.loadContentModules)
      throw new Error(`Content compile has no content module provider loader: ${moduleId}`)
    const provide = await options.loadContentModules(moduleId)
    assertPluginContentModules(provide, provider)
    providers.set(provider, provide)
    assertNotCancelled()
  }
  const askProvider = (provider: string, provide: PluginContentModules, contentRequest: ContentModuleRequest) => {
    return provide(
      contentRequest,
      request.snapshots && Object.hasOwn(request.snapshots, provider) ? request.snapshots[provider] : undefined
    )
  }

  const provideModule = (
    provider: string,
    provide: PluginContentModules,
    moduleRequest: ContentModuleSourceRequest
  ): ProvidedContentModule | null => {
    const module = askProvider(provider, provide, moduleRequest)
    if (module === null) return null
    if (
      !module ||
      typeof module !== 'object' ||
      typeof module.source !== 'string' ||
      typeof module.contentType !== 'string'
    ) {
      throw new Error(`Invalid content module: ${moduleRequest.specifier} (${provider})`)
    }
    assertContentModuleId(module.id)
    return { provider, module }
  }

  const getCompiler = (contentType: string, path: string): ContentModuleCompiler => {
    const key = JSON.stringify([contentType, path])
    const existing = compilers.get(key)
    if (existing) return existing
    let selected: { provider: string; compile: ContentModuleCompiler } | undefined
    for (const [provider, provide] of providers) {
      const compile = askProvider(provider, provide, { kind: 'compiler', contentType, path })
      if (compile === null) continue
      if (typeof compile !== 'function')
        throw new Error(`Invalid content module compiler for ${path} (${contentType}, ${provider})`)
      if (selected) {
        const conflicts = [selected.provider, provider].sort().join(', ')
        throw createContentCompileError(
          `Conflicting content module compilers for ${path} (${contentType}): ${conflicts}`,
          'lite-wiki:content-handler',
          {
            translationKey: '@lite-wiki/content-compiler:contentModuleCompilerConflict',
            values: { contentType, path, providers: conflicts }
          }
        )
      }
      selected = { provider, compile }
    }
    if (!selected) {
      throw createContentCompileError(`No content compiler for ${path} (${contentType})`, 'lite-wiki:content-handler', {
        translationKey: '@lite-wiki/content-compiler:contentHandlerMissing',
        values: { contentType, path }
      })
    }
    compilers.set(key, selected.compile)
    return selected.compile
  }

  const transformSource = async (module: ContentModule, purpose: 'entity' | 'preview'): Promise<string> => {
    assertNotCancelled()
    const { id, contentType, source } = module
    const path = module.path ?? id
    const title = module.title ?? path
    if (purpose === 'preview') validatePreviewModuleSource(source)
    const plainText = purpose === 'entity' && contentType === 'text/plain'
    const compiler = plainText || isJavaScriptMimeType(contentType) ? null : getCompiler(contentType, path)
    const slot = JSON.stringify([id, purpose])
    const key = JSON.stringify([path, title, contentType])
    const cached = cache.sources.get(slot)
    if (cached?.key === key && cached.rawSource === source && cached.compiler === compiler) {
      stats.hits++
      cache.sources.delete(slot)
      cache.sources.set(slot, cached)
      return cached.source
    }
    stats.misses++
    let compiled = source
    if (plainText) {
      compiled = `export default ${JSON.stringify(source)};`
    } else if (compiler) {
      compiled = await compiler(normalizeModuleAttributesForCompiler(source), {
        contentType,
        path,
        purpose,
        title
      })
      if (typeof compiled !== 'string') {
        throw createContentCompileError(
          `Content handler returned a non-string module source: ${id}`,
          'lite-wiki:content-handler'
        )
      }
      compiled = restoreModuleAttributesAfterCompiler(compiled)
    }
    assertNotCancelled()
    cache.sources.delete(slot)
    cache.sources.set(slot, { key, rawSource: source, compiler, source: compiled })
    while (cache.sources.size > cache.maxEntries) {
      const oldest = cache.sources.keys().next().value
      if (oldest === undefined) break
      cache.sources.delete(oldest)
    }
    return compiled
  }

  const resolveImports = (source: string, importer: ContentModuleReference, origin: string) => {
    if (collectDynamicImportDiagnostics(source).length > 0) {
      throw createContentCompileError(
        'Dynamic import must use a string literal, and import attributes must be static objects.',
        origin,
        { translationKey: '@lite-wiki/content-compiler:dynamicImportNotStatic' }
      )
    }
    const dependencies: ProvidedContentModule[] = []
    const rewritten = rewriteModuleRequests(
      source,
      (moduleRequest) => {
        const { specifier, attributes } = moduleRequest
        const name = attributes[runtimeResolverAttributeKey]
        // 普通带 type 的导入由 Runtime 读取原资源，不交给内容提供者。
        if (name !== undefined || attributes.type === undefined) {
          let target: ProvidedContentModule | null = null
          for (const [provider, provide] of providers) {
            const resolved = provideModule(provider, provide, { kind: 'module', specifier, importer, attributes })
            if (!resolved) continue
            if (target) {
              const conflicts = [target.provider, provider].sort().join(', ')
              throw createContentCompileError(
                `Conflicting content module providers for ${specifier}: ${conflicts}`,
                origin,
                {
                  translationKey: '@lite-wiki/content-compiler:contentModuleImportConflict',
                  values: { specifier, providers: conflicts }
                }
              )
            }
            target = resolved
          }
          if (target) {
            dependencies.push(target)
            const quote = source[moduleRequest.specifierStart - 1]
            return target.module.id.replaceAll('\\', '\\\\').replaceAll(quote, '\\' + quote)
          }
          if (name !== undefined) {
            throw createContentCompileError(
              `Content module not found: ${specifier} (resolver: ${name})`,
              'lite-wiki:resolver-import',
              {
                translationKey: '@lite-wiki/content-compiler:unresolvedContentImport',
                values: { specifier, resolver: name }
              }
            )
          }
        }
        // 普通 Runtime 导入保留原说明符和 type；相对地址按实际编译模块地址加载。
        if (
          attributes.type !== undefined ||
          moduleAliases.has(specifier) ||
          moduleIds.has(specifier) ||
          specifier.startsWith('./') ||
          specifier.startsWith('../')
        )
          return null
        throw createContentCompileError(`Unsupported module import: ${specifier}`, origin, {
          translationKey: '@lite-wiki/content-compiler:unsupportedImport',
          values: { specifier }
        })
      },
      { removeAttribute: runtimeResolverAttributeKey }
    )
    return { source: rewritten, dependencies }
  }

  const compileModule = async ({ provider, module }: ProvidedContentModule, ancestors: readonly string[]) => {
    assertNotCancelled()
    const { id } = module
    const owner = owners.get(id)
    if (owner !== undefined && owner !== provider)
      throw new Error(`Duplicate content module ID: ${id} (${owner}, ${provider})`)
    if (ancestors.includes(id)) {
      const chain = [...ancestors, id].join(' -> ')
      throw createContentCompileError(`Cyclic content module imports: ${chain}`, 'lite-wiki:content-import', {
        translationKey: '@lite-wiki/content-compiler:contentModuleCycle',
        values: { chain }
      })
    }
    if (modules.has(id)) return
    owners.set(id, provider)
    const source = await transformSource(module, 'entity')
    const resolved = resolveImports(source, { id, provider }, 'lite-wiki:content-import')
    modules.set(id, {
      id,
      source: resolved.source,
      dependencies: [...new Set(resolved.dependencies.map(({ module }) => module.id))]
    })
    for (const dependency of resolved.dependencies) await compileModule(dependency, [...ancestors, id])
  }

  const { id: entryId, provider } = request.entry
  assertContentModuleId(entryId)
  const entryProvider = providers.get(provider)
  if (!entryProvider) throw new Error(`Content module provider not found: ${provider}`)
  const entry = provideModule(provider, entryProvider, { kind: 'module', specifier: entryId, attributes: {} })
  if (!entry) throw contentModuleNotFound(entryId)
  await compileModule(entry, [])
  let previewSource: string | null = null
  if (request.previewSource?.trim()) {
    const input = { ...entry.module, source: request.previewSource }
    const source = await transformSource(input, 'preview')
    const resolved = resolveImports(source, { id: entry.module.id, provider }, 'lite-wiki:component-preview')
    previewSource = resolved.source
    for (const dependency of resolved.dependencies) await compileModule(dependency, [])
  }
  return { cache: stats, current: entry.module.id, modules: Object.fromEntries(modules), previewSource }
}

function assertContentModuleId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !id.startsWith('$:/') || id.length <= 3 || /[\r\n\0]/.test(id)) {
    throw new Error(`Invalid content module ID: ${String(id)}`)
  }
}

function contentModuleNotFound(id: string) {
  return createContentCompileError(`Content module not found: ${id}`, 'lite-wiki:content-import', {
    translationKey: '@lite-wiki/content-compiler:contentModuleNotFound',
    values: { id }
  })
}

export function serializeContentDiagnostic(error: unknown): ContentDiagnostic {
  const record = isRecord(error) ? error : null
  const message = getString(record, 'message') ?? (error instanceof Error ? error.message : String(error))
  const diagnostic: ContentDiagnostic = { message }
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

function validatePreviewModuleSource(source: string) {
  const { hasDefaultExport, hasNamedExport } = analyzeTopLevelModuleExports(source)
  if (!hasDefaultExport) {
    throw createContentCompileError(
      'Component preview module must explicitly use export default.',
      'lite-wiki:component-preview',
      {
        translationHintKey: '@lite-wiki/content-compiler:componentPreviewDefaultExportRequiredHint',
        translationKey: '@lite-wiki/content-compiler:componentPreviewDefaultExportRequiredMessage',
        translationTitleKey: '@lite-wiki/content-compiler:componentPreviewDefaultExportRequiredTitle'
      }
    )
  }

  if (hasNamedExport) {
    throw createContentCompileError(
      'Component preview module only supports import and export default.',
      'lite-wiki:component-preview',
      {
        translationHintKey: '@lite-wiki/content-compiler:componentPreviewDefaultExportRequiredHint',
        translationKey: '@lite-wiki/content-compiler:componentPreviewNamedExportUnsupportedMessage',
        translationTitleKey: '@lite-wiki/content-compiler:componentPreviewDefaultExportRequiredTitle'
      }
    )
  }
}

function createContentCompileError(
  message: string,
  origin: string,
  translation?: ContentErrorTranslation
): Error & ContentDiagnostic {
  const error = new Error(message) as Error & ContentDiagnostic
  error.message = message
  error.origin = origin
  error.reason = message
  if (translation) Object.assign(error, translation)
  return error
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

function getValues(record: Record<string, unknown> | null): ContentDiagnosticValues | undefined {
  const value = record?.['values']
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const values: ContentDiagnosticValues = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string' || typeof entry === 'number') values[key] = entry
  }
  return Object.keys(values).length > 0 ? values : undefined
}
