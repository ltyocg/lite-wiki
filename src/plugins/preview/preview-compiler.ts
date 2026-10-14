import { parseResourceUri } from '../../kernel/resources/resource-address.ts'
import {
  collectModuleSpecifiers,
  resolveComponentDependencyPath,
  resolveLocalCssModuleFilePath,
} from '../wiki-domain/component-imports.ts'
import type { LiteWikiComponentPath } from '../wiki-domain/wiki-paths.ts'
import { getPreviewCompilerDependencies } from './preview-compiler-dependencies.ts'
import type {
  CompiledPreviewModule,
  CompiledPreviewResource,
  PreviewCompileEntity,
  PreviewCompileRequest,
  PreviewCompileResource,
  PreviewCompileResult,
  PreviewDiagnostic,
} from './preview-types.ts'
import { createLocalCssModuleSource } from './runtime-css-module.ts'
import { transpileJsxModule } from './runtime-jsx.ts'

export const previewCompilerVersion = 'preview-compiler-v1'

export type PreviewCompilerCache = {
  modules: Map<string, CompiledPreviewModule>
  resources: Map<string, CompiledPreviewResource>
  maxEntries: number
}

export type PreviewCompilerOptions = {
  cache?: PreviewCompilerCache
  isCancelled?: () => boolean
}

export function createPreviewCompilerCache(maxEntries = 128): PreviewCompilerCache {
  return {
    modules: new Map(),
    resources: new Map(),
    maxEntries,
  }
}

export async function compilePreviewRequest(
  request: PreviewCompileRequest,
  options: PreviewCompilerOptions = {},
): Promise<PreviewCompileResult> {
  const cache = options.cache ?? createPreviewCompilerCache()
  const stats = { hits: 0, misses: 0 }
  const componentMap = new Map<LiteWikiComponentPath, PreviewCompileEntity>()
  const styleMap = new Map<string, PreviewCompileResource>()
  const variableMap = new Map<string, PreviewCompileResource>()

  for (const component of request.components) {
    if (component.kind === 'component') componentMap.set(component.path as LiteWikiComponentPath, component)
  }
  for (const style of request.styles) styleMap.set(style.path, style)
  for (const variable of request.variables) variableMap.set(variable.path, variable)

  const compiledComponents = new Map<LiteWikiComponentPath, CompiledPreviewModule>()
  const compiledStyles = new Map<string, CompiledPreviewResource>()
  const compiledVariables = new Map<string, CompiledPreviewResource>()
  const current = await compileEntity(request.currentEntity)
  const componentStack: LiteWikiComponentPath[] = []

  if (request.currentEntity.kind === 'component') {
    compiledComponents.set(request.currentEntity.path as LiteWikiComponentPath, current)
  }

  if (request.currentEntity.kind === 'component') {
    componentStack.push(request.currentEntity.path as LiteWikiComponentPath)
    try {
      await ensureDependencies(current)
    } finally {
      componentStack.pop()
    }
  } else {
    await ensureDependencies(current)
  }

  let previewSource: string | null = null
  if (request.currentEntity.kind === 'component' && (request.currentEntity.previewSource?.trim() ?? '') !== '') {
    previewSource = compileComponentPreviewSource(request.currentEntity)
  }

  const runtimeSources = [
    {
      originPath:
        request.currentEntity.kind === 'component' ? (request.currentEntity.path as LiteWikiComponentPath) : undefined,
      source: current.source,
    },
    ...[...compiledComponents.values()].map((module) => ({
      originPath: module.path as LiteWikiComponentPath,
      source: module.source,
    })),
    ...(previewSource && request.currentEntity.kind === 'component'
      ? [{ originPath: request.currentEntity.path as LiteWikiComponentPath, source: previewSource }]
      : []),
  ]
  const runtimeDependencies = new Map<string, LiteWikiComponentPath | undefined>()
  for (const { originPath, source } of runtimeSources) {
    for (const specifier of collectModuleSpecifiers(source)) {
      if (
        resolveComponentDependencyPath(specifier, originPath) ||
        resolveLocalCssModuleFilePath(specifier, originPath) ||
        isVarFileSpecifier(specifier)
      ) {
        runtimeDependencies.set(specifier, originPath)
      }
    }
  }

  for (const [specifier, originPath] of runtimeDependencies) {
    const stylePath = resolveLocalCssModuleFilePath(specifier, originPath)
    if (stylePath) {
      const style = styleMap.get(stylePath)
      if (!style) {
        throw createPreviewCompileError(`未找到可导入的 CSS Module“${stylePath}”。`, 'lite-wiki:preview-import')
      }
      if (style.type !== 'text/css') {
        throw createPreviewCompileError(`本地 CSS Module 不是有效的 CSS 文件：${stylePath}`, 'lite-wiki:preview-import')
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
          source: createLocalCssModuleSource(style.text, stylePath),
        }),
        stats,
      )
      compiledStyles.set(stylePath, compiledStyle)
      continue
    }

    if (isVarFileSpecifier(specifier)) {
      const variablePath = canonicalVariablePath(specifier)
      const variable = variableMap.get(variablePath)
      if (!variable) {
        throw createPreviewCompileError(`未找到可导入的变量文件“${specifier}”。`, 'lite-wiki:var-import')
      }
      const compiledVariable = getCachedResource(
        cache,
        'variable',
        variablePath,
        variable.type,
        variable.text,
        () => ({
          cacheKey: createPreviewCacheKey('variable', variablePath, variable.type, variable.text),
          path: specifier,
          source: createVarModuleSource(specifier, variable),
        }),
        stats,
      )
      compiledVariables.set(specifier, compiledVariable)
    }
  }

  return {
    cache: stats,
    components: Object.fromEntries(compiledComponents),
    current,
    diagnostics: [],
    previewSource,
    styles: Object.fromEntries(compiledStyles),
    variables: Object.fromEntries(compiledVariables),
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
          entity.kind === 'component' ? compileComponentSource(entity) : await compileDocumentSource(entity)
        return {
          cacheKey,
          dependencies: collectComponentDependencies(
            source,
            entity.kind === 'component' ? (entity.path as LiteWikiComponentPath) : undefined,
          ),
          path: entity.path,
          source,
        }
      },
      stats,
    )
  }

  async function ensureDependencies(module: CompiledPreviewModule) {
    assertNotCancelled()
    await Promise.all(
      module.dependencies.map((dependency) => ensureCompiledComponent(dependency as LiteWikiComponentPath)),
    )
  }

  async function ensureCompiledComponent(path: LiteWikiComponentPath) {
    assertNotCancelled()
    if (componentStack.includes(path)) {
      throw createPreviewCompileError(
        `暂不支持循环组件导入：${[...componentStack, path].join(' -> ')}`,
        'lite-wiki:component-import',
      )
    }

    const existing = compiledComponents.get(path)
    if (existing) return existing

    const component = componentMap.get(path)
    if (!component) {
      throw createPreviewCompileError(`未找到可导入的组件“${path}”。`, 'lite-wiki:component-import')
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
    if (options.isCancelled?.()) throw createPreviewCompileError('预览编译已取消。', 'lite-wiki:cancelled', 'cancelled')
  }
}

export function invalidatePreviewCompilerCache(cache: PreviewCompilerCache, paths: readonly string[]) {
  const pathSet = new Set(paths)
  for (const [key, module] of cache.modules) if (pathSet.has(module.path)) cache.modules.delete(key)
  for (const [key, resource] of cache.resources) if (pathSet.has(resource.path)) cache.resources.delete(key)
}

export function createPreviewCacheKey(kind: string, path: string, contentType: string, source: string): string {
  return `${previewCompilerVersion}:${kind}:${path}:${contentType}:${hashString(source)}`
}

export function serializePreviewDiagnostic(error: unknown): PreviewDiagnostic {
  const record = isRecord(error) ? error : null
  const message = getString(record, 'message') ?? (error instanceof Error ? error.message : String(error))
  return {
    ...(getString(record, 'code') ? { code: getString(record, 'code') } : {}),
    ...(getNumber(record, 'column') ? { column: getNumber(record, 'column') } : {}),
    ...(getString(record, 'hint') ? { hint: getString(record, 'hint') } : {}),
    ...(getNumber(record, 'line') ? { line: getNumber(record, 'line') } : {}),
    message,
    ...(getString(record, 'origin') ? { origin: getString(record, 'origin') } : {}),
    ...(getString(record, 'reason') ? { reason: getString(record, 'reason') } : {}),
    ...(getString(record, 'title') ? { title: getString(record, 'title') } : {}),
  }
}

function getCachedModule(
  cache: PreviewCompilerCache,
  cacheKey: string,
  path: string,
  create: () => CompiledPreviewModule | Promise<CompiledPreviewModule>,
  stats: { hits: number; misses: number },
): Promise<CompiledPreviewModule> {
  const cached = cache.modules.get(cacheKey)
  if (cached) {
    stats.hits += 1
    return Promise.resolve(cached)
  }

  stats.misses += 1
  return Promise.resolve(create()).then((compiled) => {
    setBoundedCacheValue(cache.modules, cache.maxEntries, cacheKey, compiled)
    for (const [key, entry] of cache.modules) if (entry.path === path && key !== cacheKey) cache.modules.delete(key)
    return compiled
  })
}

function getCachedResource(
  cache: PreviewCompilerCache,
  kind: string,
  path: string,
  contentType: string,
  source: string,
  create: () => CompiledPreviewResource,
  stats: { hits: number; misses: number },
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

async function compileDocumentSource(entity: PreviewCompileEntity): Promise<string> {
  const source = await getPreviewCompilerDependencies().compileMdx(
    entity.source,
    entity.contentType === 'text/markdown' ? 'md' : 'mdx',
  )
  validateSupportedImports(source, 'lite-wiki:document-import')
  return source
}

function compileComponentSource(entity: PreviewCompileEntity): string {
  validateJsxModuleSource(entity.source)
  const source = transpileJsxModule(entity.source, {
    fileName: entity.id ?? entity.path,
    typescript: entity.contentType === 'text/tsx',
  })
  validateSupportedImports(source, 'lite-wiki:component-import', entity.path as LiteWikiComponentPath)
  return source
}

function compileComponentPreviewSource(entity: PreviewCompileEntity): string {
  const previewSource = entity.previewSource ?? ''
  validatePreviewModuleSource(previewSource)
  const source = transpileJsxModule(previewSource, {
    fileName: `${entity.id ?? entity.path}.preview`,
    typescript: entity.contentType === 'text/tsx',
  })
  validateSupportedImports(source, 'lite-wiki:component-preview', entity.path as LiteWikiComponentPath)
  return source
}

function collectComponentDependencies(source: string, originPath?: LiteWikiComponentPath): LiteWikiComponentPath[] {
  return collectModuleSpecifiers(source)
    .map((specifier) => resolveComponentDependencyPath(specifier, originPath))
    .filter((path): path is LiteWikiComponentPath => Boolean(path))
}

function validateSupportedImports(source: string, origin: string, originPath?: LiteWikiComponentPath) {
  for (const specifier of collectModuleSpecifiers(source)) {
    if (!isSupportedSpecifier(specifier, originPath)) {
      throw createPreviewCompileError(`不支持的模块导入：${specifier}`, origin, 'unsupported-import')
    }
  }
}

function isSupportedSpecifier(specifier: string, originPath?: LiteWikiComponentPath): boolean {
  return (
    specifier === 'react' ||
    specifier === 'react/jsx-runtime' ||
    resolveComponentDependencyPath(specifier, originPath) !== null ||
    resolveLocalCssModuleFilePath(specifier, originPath) !== null ||
    isVarFileSpecifier(specifier)
  )
}

function isVarFileSpecifier(specifier: string): boolean {
  return parseResourceUri(specifier)?.namespace === 'resource' && specifier.endsWith('.json')
}

function canonicalVariablePath(specifier: string): string {
  const resource = parseResourceUri(specifier)
  if (!resource || resource.namespace !== 'resource' || !specifier.endsWith('.json')) {
    throw createPreviewCompileError(`不是有效的变量资源地址：${specifier}`, 'lite-wiki:var-import')
  }
  return resource.canonicalUri
}

function createVarModuleSource(specifier: string, file: PreviewCompileResource): string {
  if (file.type === 'application/json' || specifier.endsWith('.json')) {
    try {
      return `export default ${JSON.stringify(JSON.parse(file.text))}`
    } catch (error) {
      throw createPreviewCompileError(
        `变量文件 ${specifier} 不是有效的 JSON：${error instanceof Error ? error.message : String(error)}`,
        'lite-wiki:var-import',
        'invalid-json',
      )
    }
  }
  return `export default ${JSON.stringify(file.text)}`
}

function validatePreviewModuleSource(source: string) {
  if (!hasDefaultExport(source)) {
    throw createPreviewCompileError(
      '组件预览模块必须显式使用 export default 导出预览配置。',
      'lite-wiki:component-preview',
      'component-preview-default-export-required',
    )
  }

  if (hasUnsupportedNamedExport(source)) {
    throw createPreviewCompileError(
      '组件预览模块当前只支持 import 与 export default，不支持其他 export 语句。',
      'lite-wiki:component-preview',
      'component-preview-named-export-unsupported',
    )
  }
}

function validateJsxModuleSource(source: string) {
  if (!hasDefaultExport(source)) {
    throw createPreviewCompileError(
      'JSX 文档必须显式使用 export default 导出默认组件，不能直接写裸 JSX 片段。',
      'lite-wiki:jsx-module',
      'jsx-default-export-required',
    )
  }

  if (hasUnsupportedNamedExport(source)) {
    throw createPreviewCompileError(
      'JSX 文档当前只支持 import 与 export default，不支持其他 export 语句。',
      'lite-wiki:jsx-module',
      'jsx-named-export-unsupported',
    )
  }
}

function hasDefaultExport(source: string): boolean {
  return /(^|[\n\r;])\s*export\s+default\b/.test(source)
}

function hasUnsupportedNamedExport(source: string): boolean {
  return /(^|[\n\r;])\s*export\s+(?!default\b)/.test(source)
}

function createPreviewCompileError(message: string, origin: string, code?: string): Error & PreviewDiagnostic {
  const error = new Error(message) as Error & PreviewDiagnostic
  error.message = message
  error.origin = origin
  error.reason = message
  if (code) error.code = code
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
