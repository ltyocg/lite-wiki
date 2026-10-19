// LiteWiki 共享 Runtime Module Loader；Boot、Core Platform 和 Preview Worker 共用。
import {
  readRuntimeCompiler,
  type RuntimeCompiler,
  runtimeCompilerResourceId,
  type RuntimeCompilerTransformOptions,
  type RuntimeResourceRecord,
  selectEffectiveRecords,
} from './bridge.ts'
import { type ModuleRequest, rewriteDynamicImportExpressions, rewriteModuleRequests } from './module-requests.ts'

export * from './bridge.ts'
export * from './module-requests.ts'
export * from './worker.ts'

export type RuntimeResourceCatalog = {
  list(): readonly RuntimeResourceRecord[]
  read(id: string): RuntimeResourceRecord | null
  resolve(specifier: string): RuntimeResourceRecord | null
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

const encodedRequestPrefix = 'litewiki-request:'
const runtimeEnvironmentGlobalSymbolDescription = 'lite-wiki.runtime'

export type RuntimeEnvironment = {
  readonly loader: RuntimeModuleLoader
}

export function publishRuntimeEnvironment(environment: RuntimeEnvironment): void {
  const globalRecord = globalThis as Record<PropertyKey, unknown>
  const symbol = Symbol.for(runtimeEnvironmentGlobalSymbolDescription)
  if (globalRecord[symbol] !== undefined) {
    throw new Error('LiteWiki Runtime Environment 已经初始化。')
  }
  globalRecord[symbol] = environment
}

export function readRuntimeEnvironment(): RuntimeEnvironment {
  const environment = (globalThis as Record<PropertyKey, unknown>)[
    Symbol.for(runtimeEnvironmentGlobalSymbolDescription)
  ]
  if (!isRuntimeEnvironment(environment)) {
    throw new Error('LiteWiki Runtime Environment 尚未初始化。')
  }
  return environment
}

export function createRuntimeModuleLoader(
  catalog: RuntimeResourceCatalog,
  options: RuntimeModuleLoaderOptions = {},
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
    },
  }

  async function ensureRuntimeCompiler(): Promise<void> {
    if (runtimeCompiler) return
    try {
      runtimeCompiler = readRuntimeCompiler()
      return
    } catch {
      // Runtime Compiler 由同一个 Resource Bundle 中的 Core 资源按需加载。
    }

    if (runtimeCompilerPromise) return runtimeCompilerPromise
    runtimeCompilerPromise = (async () => {
      const record = catalog.read(runtimeCompilerResourceId)
      if (!record || record.content.kind !== 'text') {
        throw new Error(`未找到 LiteWiki Runtime Compiler：${runtimeCompilerResourceId}`)
      }

      const url = createBlobUrl(record.content.text, record.content.mimeType)
      try {
        await import(url)
      } catch (error) {
        throw new Error(`LiteWiki Runtime Compiler 加载失败：${runtimeCompilerResourceId}`, { cause: error })
      } finally {
        URL.revokeObjectURL(url)
      }

      try {
        runtimeCompiler = readRuntimeCompiler()
      } catch (error) {
        throw new Error(`LiteWiki Runtime Compiler 未注册：${runtimeCompilerResourceId}`, { cause: error })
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
      state: 'loading',
    }
    moduleInstances.set(id, instance)

    try {
      if (!isJavaScriptModule(record.content.mimeType)) {
        instance.exports.__esModule = true
        instance.exports.default = parseImportedResource(record, attributes)
        instance.state = 'loaded'
        return instance.exports
      }
      const source = prepareRuntimeModuleSource(record.content.text, id, runtimeCompiler!)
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
        source,
      ) as (
        module: { exports: Record<string, unknown> },
        exports: Record<string, unknown>,
        require: (specifier: unknown, options?: unknown) => Record<string, unknown>,
        filename: string,
        dirname: string,
        dynamicImport: (specifier: unknown, options?: unknown) => Promise<Record<string, unknown>>,
      ) => void
      execute(module, module.exports, require, id, getResourceDirectory(id), dynamicImport)
      instance.exports = module.exports
      instance.state = 'loaded'
      return instance.exports
    } catch (error) {
      moduleInstances.delete(id)
      throw error
    }
  }

  function requireModule(specifierValue: unknown, optionsValue: unknown, originId: string): Record<string, unknown> {
    const request = decodeModuleRequest(specifierValue, optionsValue)
    const targetId = resolveResourceRequest(request, originId)
    if (targetId) return executeModule(targetId, request.attributes)

    throw new Error(`无法解析运行时模块“${request.specifier}”（来自“${originId}”）。`)
  }

  async function importModule(
    specifierValue: unknown,
    optionsValue: unknown,
    originId: string,
  ): Promise<Record<string, unknown>> {
    const request = decodeModuleRequest(specifierValue, optionsValue)
    if (request.userResourceId === null && isNativeModuleUrl(request.specifier)) {
      return (await import(request.specifier)) as Record<string, unknown>
    }
    return requireModule(specifierValue, optionsValue, originId)
  }

  function resolveResourceRequest(request: DecodedModuleRequest, originId: string): string | null {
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
      if (!resourceId) throw new Error(`未找到运行时模块“${request.specifier}”（来自“${originId}”）。`)
      return resourceId
    }

    const record = catalog.resolve(request.specifier)
    return record?.id ?? null
  }

  function createResourceUrl(id: string): string {
    const existingUrl = resourceUrls.get(id)
    if (existingUrl) return existingUrl
    const record = readTextResource(catalog, id)
    const url = createBlobUrl(record.content.text, record.content.mimeType)
    resourceUrls.set(id, url)
    return url
  }
}

export function createRecordCatalog(records: readonly RuntimeResourceRecord[]): RuntimeResourceCatalog {
  const effectiveRecords = selectEffectiveRecords(records)
  const recordsById = new Map(effectiveRecords.map((record) => [record.id, record]))
  const recordsBySpecifier = new Map<string, RuntimeResourceRecord>()

  for (const record of effectiveRecords) {
    setRecordSpecifier(recordsBySpecifier, record.id, record)
    const moduleAlias = typeof record.fields.moduleAlias === 'string' ? record.fields.moduleAlias : null
    if (moduleAlias) setRecordSpecifier(recordsBySpecifier, moduleAlias, record)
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
    },
  }
}

function setRecordSpecifier(
  recordsBySpecifier: Map<string, RuntimeResourceRecord>,
  specifier: string,
  record: RuntimeResourceRecord,
): void {
  const existing = recordsBySpecifier.get(specifier)
  if (existing && existing.id !== record.id) {
    throw new Error(`运行时模块标识冲突：${specifier} 同时指向 ${existing.id} 和 ${record.id}`)
  }
  recordsBySpecifier.set(specifier, record)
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
          attributes.liteWiki === 'user-resource' && typeof request.specifier === 'string' ? request.specifier : null,
      }
    } catch {
      throw new Error(`LiteWiki 模块请求编码无效：${specifier}`)
    }
  }

  const attributes = readImportAttributes(optionsValue)
  return {
    attributes,
    specifier,
    userResourceId: attributes.liteWiki === 'user-resource' ? specifier : null,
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
    { removeAllAttributes: true },
  )
  try {
    const options: RuntimeCompilerTransformOptions = {
      filePath: originId,
      transforms: ['typescript', 'jsx', 'imports'],
    }
    return compiler.transform(normalizedAttributes, options)
  } catch (error) {
    throw new Error(`运行时模块编译失败：${originId}`, { cause: error })
  }
}

function encodeModuleRequest(request: ModuleRequest): string {
  return `${encodedRequestPrefix}${encodeURIComponent(
    JSON.stringify({
      attributes: Object.fromEntries(request.attributeEntries.map((entry) => [entry.key, entry.value])),
      specifier: request.specifier,
    }),
  )}`
}

function readImportAttributes(options: unknown): Readonly<Record<string, unknown>> {
  if (!isRecord(options) || !isRecord(options.with)) return {}
  return options.with
}

function isRuntimeEnvironment(value: unknown): value is RuntimeEnvironment {
  if (!value || typeof value !== 'object') return false
  const loader = (value as Partial<RuntimeEnvironment>).loader
  return Boolean(loader) && typeof loader?.import === 'function'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function readTextResource(catalog: RuntimeResourceCatalog, id: string): RuntimeResourceRecord {
  const record = catalog.read(id)
  if (!record) throw new Error(`未找到运行时资源：${id}`)
  if (record.content.kind !== 'text') throw new Error(`运行时资源不是文本资源：${id}`)
  return record
}

function parseImportedResource(record: RuntimeResourceRecord, attributes: Readonly<Record<string, unknown>>): unknown {
  if (record.content.mimeType === 'application/json' && attributes.type === 'json') {
    try {
      return JSON.parse(record.content.text)
    } catch (error) {
      throw new Error(`JSON 资源解析失败：${record.id}`, { cause: error })
    }
  }
  if (record.content.mimeType === 'text/plain' && (attributes.type === 'text' || attributes.type === 'text/plain')) {
    return record.content.text
  }
  throw new Error(`运行时资源缺少受支持的 import attribute：${record.id}`)
}

function resolveRelativeResourceId(
  catalog: RuntimeResourceCatalog,
  originId: string,
  specifier: string,
): string | null {
  const originSegments = originId.split('/').filter(Boolean)
  originSegments.pop()
  for (const segment of specifier.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (originSegments.length === 0) return null
      originSegments.pop()
      continue
    }
    originSegments.push(segment)
  }

  const baseId = originSegments.join('/')
  const candidates = [baseId, `${baseId}.js`, `${baseId}.json`, `${baseId}.css`, `${baseId}.txt`]
  return candidates.find((candidate) => catalog.read(candidate) !== null) ?? null
}

function getResourceDirectory(id: string): string {
  const slash = id.lastIndexOf('/')
  return slash === -1 ? '' : id.slice(0, slash)
}

function isRelativeSpecifier(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../')
}

function isNativeModuleUrl(specifier: string): boolean {
  return /^(?:blob|data|file|http|https):/i.test(specifier)
}

function isJavaScriptModule(mimeType: string): boolean {
  return mimeType === 'application/javascript' || mimeType === 'text/javascript'
}

function createBlobUrl(source: string, mimeType: string): string {
  return URL.createObjectURL(new Blob([source], { type: mimeType }))
}
