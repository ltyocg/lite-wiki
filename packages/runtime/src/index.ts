// LiteWiki 共享 Runtime Module Loader；Boot、Core Platform 和 Preview Worker 共用。
import {
  isRuntimeResourceBundle,
  isTextMimeType,
  type RuntimeCompiler,
  runtimeCompilerResourceId,
  type RuntimeCompilerTransformOptions,
  type RuntimeResource,
  type RuntimeStoreItem,
  selectEffectiveResources,
} from './bridge.ts'
import { runtimeApi } from './global.ts'
import { type ModuleRequest, rewriteDynamicImportExpressions, rewriteModuleRequests } from './module-requests.ts'

export * from './bridge.ts'
export {
  defineSharedObjectKey,
  getGlobalSharedObjectRegistry,
  getOrCreateGlobalSharedObjectRegistry,
  runtimeApi,
  runtimeGlobalSymbolDescription,
  type RuntimeApi,
  type SharedObjectKey,
  type SharedObjectRegistry
} from './global.ts'
export * from './module-requests.ts'
export * from './worker.ts'

export type RuntimeResourceCatalog = {
  list(): readonly RuntimeResource[]
  read(id: string): RuntimeResource | null
  resolve(specifier: string): RuntimeResource | null
}

export type RuntimeModuleLoader = {
  createResourceUrl(id: string): string
  dispose(): void
  import(id: string): Promise<Record<string, unknown>>
}

export type RuntimeModuleLoaderOptions = {
  runtimeCompiler?: RuntimeCompiler
}

type RuntimeModuleInstance = {
  exports: Record<string, unknown>
  state: 'loading' | 'loaded'
}

type DecodedModuleRequest = {
  attributes: Readonly<Record<string, unknown>>
  specifier: string
  userResourceId: string | null
}

// 构建期把 import attributes 编码进 specifier：运行时 require 只有一个字符串参数，请求上下文只能随字符串传递。
const encodedRequestPrefix = 'litewiki-request:'

export function createRuntimeModuleLoader(
  catalog: RuntimeResourceCatalog,
  options: RuntimeModuleLoaderOptions = {}
): RuntimeModuleLoader {
  const moduleInstances = new Map<string, RuntimeModuleInstance>()
  const resourceUrls = new Map<string, string>()
  let runtimeCompiler = options.runtimeCompiler
  let runtimeCompilerPromise: Promise<void> | undefined

  return {
    createResourceUrl,
    dispose() {
      for (const url of resourceUrls.values()) URL.revokeObjectURL(url)
      resourceUrls.clear()
      moduleInstances.clear()
    },
    async import(id) {
      await ensureRuntimeCompiler()
      return executeModule(id)
    }
  }

  async function ensureRuntimeCompiler(): Promise<void> {
    if (runtimeCompiler) return
    try {
      runtimeCompiler = runtimeApi.readRuntimeCompiler()
      return
    } catch {
      // Core 资源可能已在同一页面发布过编译器；读不到才需要从 Resource Bundle 拉取并执行。
    }

    // 并发 import 共享同一次加载，避免重复执行编译器模块。
    if (runtimeCompilerPromise) return runtimeCompilerPromise
    runtimeCompilerPromise = (async () => {
      const record = catalog.read(runtimeCompilerResourceId)
      if (!record || !isTextMimeType(record.content.mimeType)) {
        throw new Error(`LiteWiki Runtime Compiler not found: ${runtimeCompilerResourceId}`)
      }

      const url = createBlobUrl(record.content.data, record.content.mimeType)
      try {
        await import(url)
      } catch (error) {
        throw new Error(`Failed to load LiteWiki Runtime Compiler: ${runtimeCompilerResourceId}`, { cause: error })
      } finally {
        URL.revokeObjectURL(url)
      }

      try {
        runtimeCompiler = runtimeApi.readRuntimeCompiler()
      } catch (error) {
        throw new Error(`LiteWiki Runtime Compiler is not registered: ${runtimeCompilerResourceId}`, { cause: error })
      }
    })()
    return runtimeCompilerPromise
  }

  function executeModule(id: string, attributes: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
    const existing = moduleInstances.get(id)
    if (existing) return existing.exports

    const record = readTextResource(catalog, id)
    const instance: RuntimeModuleInstance = {
      exports: {},
      state: 'loading'
    }
    // 先注册再执行：循环依赖的另一方会拿到这份尚未填充的 exports，与原生 ESM 的部分初始化语义一致。
    moduleInstances.set(id, instance)

    try {
      if (!isJavaScriptModule(record.content.mimeType)) {
        instance.exports.__esModule = true
        instance.exports.default = parseImportedResource(record, attributes)
        instance.state = 'loaded'
        return instance.exports
      }
      const source = prepareRuntimeModuleSource(record.content.data, id, runtimeCompiler!)
      const module = { exports: instance.exports }
      const require = (specifier: unknown, options?: unknown) => requireModule(specifier, options, id)
      const dynamicImport = (specifier: unknown, options?: unknown) => importModule(specifier, options, id)
      const execute = new Function(
        'module',
        'exports',
        'require',
        '__filename',
        '__dirname',
        '__liteWikiImport',
        source
      ) as (
        module: { exports: Record<string, unknown> },
        exports: Record<string, unknown>,
        require: (specifier: unknown, options?: unknown) => Record<string, unknown>,
        filename: string,
        dirname: string,
        dynamicImport: (specifier: unknown, options?: unknown) => Promise<Record<string, unknown>>
      ) => void
      execute(module, module.exports, require, id, getResourceDirectory(id), dynamicImport)
      instance.exports = module.exports
      instance.state = 'loaded'
      return instance.exports
    } catch (error) {
      // 执行失败时丢弃半成品实例，下一次 import 会重新执行，而不是永远拿到损坏的 exports。
      moduleInstances.delete(id)
      throw error
    }
  }

  function requireModule(specifierValue: unknown, optionsValue: unknown, originId: string): Record<string, unknown> {
    const request = decodeModuleRequest(specifierValue, optionsValue)
    const targetId = resolveResourceRequest(request, originId)
    if (targetId) return executeModule(targetId, request.attributes)

    throw new Error(`Unable to resolve runtime module "${request.specifier}" (from "${originId}").`)
  }

  async function importModule(
    specifierValue: unknown,
    optionsValue: unknown,
    originId: string
  ): Promise<Record<string, unknown>> {
    const request = decodeModuleRequest(specifierValue, optionsValue)
    if (request.userResourceId === null && isNativeModuleUrl(request.specifier)) {
      return (await import(request.specifier)) as Record<string, unknown>
    }
    return requireModule(specifierValue, optionsValue, originId)
  }

  function resolveResourceRequest(request: DecodedModuleRequest, originId: string): string | null {
    // 用户资源（with { liteWiki: 'user-resource' }）不参与模块解析，ResourceId 由调用方直接指定。
    if (request.userResourceId !== null) {
      readTextResource(catalog, request.userResourceId)
      return request.userResourceId
    }

    if (request.specifier.startsWith('$:/')) {
      readTextResource(catalog, request.specifier)
      return request.specifier
    }

    if (isRelativeSpecifier(request.specifier)) {
      const resourceId = resolveRelativeResourceId(catalog, originId, request.specifier)
      if (!resourceId) throw new Error(`Runtime module not found: "${request.specifier}" (from "${originId}").`)
      return resourceId
    }

    const record = catalog.resolve(request.specifier)
    return record?.id ?? null
  }

  function createResourceUrl(id: string): string {
    const existingUrl = resourceUrls.get(id)
    if (existingUrl) return existingUrl
    const record = readTextResource(catalog, id)
    const url = createBlobUrl(record.content.data, record.content.mimeType)
    resourceUrls.set(id, url)
    return url
  }
}

export function createRecordCatalog(
  items: readonly RuntimeResource[] | readonly RuntimeStoreItem[],
  options?: { moduleAliases?: Readonly<Record<string, string>> }
): RuntimeResourceCatalog {
  const hasBundles = items.some(isRuntimeResourceBundle)
  const effectiveRecords = hasBundles
    ? selectEffectiveResources(items as readonly RuntimeStoreItem[])
    : [...(items as readonly RuntimeResource[])]
  const recordsById = new Map(effectiveRecords.map((record) => [record.id, record]))
  const recordsBySpecifier = new Map<string, RuntimeResource>()

  for (const record of effectiveRecords) {
    setRecordSpecifier(recordsBySpecifier, record.id, record)
    for (const moduleSpecifier of inferApplicationModuleSpecifiers(record.id)) {
      setRecordSpecifier(recordsBySpecifier, moduleSpecifier, record)
    }
  }

  const moduleAliases = options?.moduleAliases ?? collectRuntimeModuleAliases(items)
  for (const [resourceId, moduleAlias] of Object.entries(moduleAliases)) {
    const record = recordsById.get(resourceId)
    if (record) setRecordSpecifier(recordsBySpecifier, moduleAlias, record)
  }

  return {
    list() {
      return effectiveRecords
    },
    read(id) {
      return recordsById.get(id) ?? null
    },
    resolve(specifier) {
      return recordsBySpecifier.get(specifier) ?? null
    }
  }
}

function collectRuntimeModuleAliases(items: readonly RuntimeResource[] | readonly RuntimeStoreItem[]): Record<string, string> {
  const aliases: Record<string, string> = {}
  for (const item of items) {
    if (!isRuntimeResourceBundle(item)) continue
    for (const [resourceId, moduleAlias] of Object.entries(item.moduleAliases ?? {})) {
      aliases[resourceId] = moduleAlias
    }
  }
  return aliases
}

function setRecordSpecifier(
  recordsBySpecifier: Map<string, RuntimeResource>,
  specifier: string,
  record: RuntimeResource
): void {
  const existing = recordsBySpecifier.get(specifier)
  if (existing && existing.id !== record.id) {
    throw new Error(`Runtime module specifier conflict: ${specifier} points to both ${existing.id} and ${record.id}`)
  }
  recordsBySpecifier.set(specifier, record)
}

/**
 * 源码模式下，插件资源仍保留 `@lite-wiki/...` 形式的 TypeScript import。
 * 应用资源的 ResourceId 已经携带了同样的包身份，因此可以在 Runtime 侧推导这些别名，
 * 不必为了运行时寻址改写插件源码。
 */
function inferApplicationModuleSpecifiers(resourceId: string): string[] {
  if (resourceId.startsWith('$:/core/')) {
    return createApplicationModuleSpecifiers('@lite-wiki/core', resourceId.slice('$:/core/'.length))
  }

  if (!resourceId.startsWith('$:/plugins/')) return []
  const relativePath = resourceId.slice('$:/plugins/'.length)
  const segments = relativePath.split('/')
  const pluginId = relativePath.startsWith('@')
    ? segments.length >= 2
      ? `${segments[0]}/${segments[1]}`
      : null
    : (segments[0] ?? null)
  if (!pluginId) return []
  const packagePath = relativePath.slice(pluginId.length).replace(/^\/+/, '')
  return createApplicationModuleSpecifiers(pluginId, packagePath)
}

function createApplicationModuleSpecifiers(packageName: string, relativePath: string): string[] {
  if (!/\.(?:js|jsx|mjs|ts|tsx)$/.test(relativePath)) return []
  const modulePath = relativePath.replace(/\.(?:js|jsx|mjs|ts|tsx)$/, '')
  const packagePath = modulePath === 'index' ? packageName : `${packageName}/${modulePath}`
  return [
    packagePath,
    `${packagePath}.js`,
    `${packagePath}.jsx`,
    `${packagePath}.mjs`,
    `${packagePath}.ts`,
    `${packagePath}.tsx`
  ]
}

function decodeModuleRequest(specifierValue: unknown, optionsValue: unknown): DecodedModuleRequest {
  const specifier = String(specifierValue)
  if (specifier.startsWith(encodedRequestPrefix)) {
    try {
      const request = JSON.parse(decodeURIComponent(specifier.slice(encodedRequestPrefix.length))) as {
        attributes?: unknown
        specifier?: unknown
      }
      const attributes = isRecord(request.attributes) ? request.attributes : {}
      return {
        attributes,
        specifier: typeof request.specifier === 'string' ? request.specifier : specifier,
        userResourceId:
          attributes.liteWiki === 'user-resource' && typeof request.specifier === 'string' ? request.specifier : null
      }
    } catch {
      throw new Error(`Invalid LiteWiki module request encoding: ${specifier}`)
    }
  }

  const attributes = readImportAttributes(optionsValue)
  return {
    attributes,
    specifier,
    userResourceId: attributes.liteWiki === 'user-resource' ? specifier : null
  }
}

function prepareRuntimeModuleSource(source: string, originId: string, compiler: RuntimeCompiler): string {
  const dynamicSource = rewriteDynamicImportExpressions(source, (expression) => {
    const options = expression.optionsSource ?? 'undefined'
    return `__liteWikiImport(${expression.argumentSource}, ${options})`
  })
  const normalizedAttributes = rewriteModuleRequests(
    dynamicSource,
    (request) => (request.attributeEntries.length === 0 ? null : encodeModuleRequest(request)),
    { removeAllAttributes: true }
  )
  try {
    const options: RuntimeCompilerTransformOptions = {
      filePath: originId,
      transforms: ['typescript', 'jsx', 'imports']
    }
    return compiler.transform(normalizedAttributes, options)
  } catch (error) {
    throw new Error(`Failed to compile runtime module: ${originId}`, { cause: error })
  }
}

function encodeModuleRequest(request: ModuleRequest): string {
  return `${encodedRequestPrefix}${encodeURIComponent(
    JSON.stringify({
      attributes: Object.fromEntries(request.attributeEntries.map((entry) => [entry.key, entry.value])),
      specifier: request.specifier
    })
  )}`
}

function readImportAttributes(options: unknown): Readonly<Record<string, unknown>> {
  if (!isRecord(options) || !isRecord(options.with)) return {}
  return options.with
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function readTextResource(catalog: RuntimeResourceCatalog, id: string): RuntimeResource {
  const record = catalog.read(id)
  if (!record) throw new Error(`Runtime resource not found: ${id}`)
  if (!isTextMimeType(record.content.mimeType)) throw new Error(`Runtime resource is not a text resource: ${id}`)
  return record
}

function parseImportedResource(record: RuntimeResource, attributes: Readonly<Record<string, unknown>>): unknown {
  if (record.content.mimeType === 'application/json' && attributes.type === 'json') {
    try {
      return JSON.parse(record.content.data)
    } catch (error) {
      throw new Error(`Failed to parse JSON resource: ${record.id}`, { cause: error })
    }
  }
  if (record.content.mimeType === 'text/plain' && (attributes.type === 'text' || attributes.type === 'text/plain')) {
    return record.content.data
  }
  throw new Error(`Runtime resource is missing a supported import attribute: ${record.id}`)
}

function resolveRelativeResourceId(
  catalog: RuntimeResourceCatalog,
  originId: string,
  specifier: string
): string | null {
  const explicitExtension = specifier.match(/\.(?:js|jsx|mjs|ts|tsx)$/)?.[0]
  const normalizedSpecifier = specifier.replace(/\.(?:js|jsx|mjs|ts|tsx)$/, '')
  const normalizedSegments = normalizedSpecifier.split('/').filter(Boolean)
  const baseSegments = originId.split('/').filter(Boolean)
  baseSegments.pop()
  for (const segment of normalizedSegments) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (baseSegments.length === 0) return null
      baseSegments.pop()
      continue
    }
    baseSegments.push(segment)
  }

  const baseId = baseSegments.join('/')
  // 相对导入通常省略扩展名，而 ResourceId 是精确字符串，只能按约定顺序枚举补全。
  const candidates = [
    ...(explicitExtension ? [`${baseId}${explicitExtension}`] : [baseId]),
    `${baseId}.js`,
    `${baseId}.jsx`,
    `${baseId}.mjs`,
    `${baseId}.ts`,
    `${baseId}.tsx`,
    `${baseId}.json`,
    `${baseId}.css`,
    `${baseId}.txt`
  ]
  return candidates.find((candidate) => catalog.read(candidate) !== null) ?? null
}

function getResourceDirectory(id: string): string {
  const slash = id.lastIndexOf('/')
  return slash === -1 ? '' : id.slice(0, slash)
}

function isRelativeSpecifier(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../')
}

// blob/data/网络 URL 属于浏览器原生模块，不在 Resource Layer 里，直接交给原生 import。
function isNativeModuleUrl(specifier: string): boolean {
  return /^(?:blob|data|file|http|https):/i.test(specifier)
}

function isJavaScriptModule(mimeType: string): boolean {
  return (
    mimeType === 'application/javascript' ||
    mimeType === 'text/javascript' ||
    mimeType === 'text/typescript' ||
    mimeType === 'text/tsx' ||
    mimeType === 'text/jsx'
  )
}

function createBlobUrl(source: string, mimeType: string): string {
  return URL.createObjectURL(new Blob([source], { type: mimeType }))
}
