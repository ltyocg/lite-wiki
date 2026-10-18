// Core Platform 的通用 Runtime Module Loader；应用启动和 Preview Worker 共用。
import {
  readRuntimeCompiler,
  type RuntimeCompiler,
  runtimeCompilerResourceId,
  type RuntimeCompilerTransformOptions,
  type RuntimeResourceRecord,
  selectEffectiveRecords,
} from '@lite-wiki/runtime-bridge'
import {
  type ModuleRequest,
  rewriteDynamicImportExpressions,
  rewriteModuleRequests,
} from '../kernel/module-requests.ts'

export type { RuntimeResourceRecord } from '@lite-wiki/runtime-bridge'

export type RuntimeResourceCatalog = {
  list(): readonly RuntimeResourceRecord[]
  read(id: string): RuntimeResourceRecord | null
}

export type RuntimeModuleLoader = {
  createResourceUrl(id: string): string
  dispose(): void
  import(id: string): Promise<Record<string, unknown>>
}

export type RuntimeModuleLoaderOptions = {
  externalModules?: Readonly<Record<string, Record<string, unknown>>>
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

export function createRuntimeModuleLoader(
  catalog: RuntimeResourceCatalog,
  options: RuntimeModuleLoaderOptions = {},
): RuntimeModuleLoader {
  const moduleInstances = new Map<string, RuntimeModuleInstance>()
  const resourceUrls = new Map<string, string>()
  const externalModules = new Map(
    Object.entries(options.externalModules ?? {}).map(([specifier, namespace]) => [
      specifier,
      normalizeExternalNamespace(namespace),
    ]),
  )
  let externalModulesPromise: Promise<void> | undefined
  let runtimeCompiler = options.runtimeCompiler
  let runtimeCompilerPromise: Promise<void> | undefined

  return {
    createResourceUrl,
    dispose() {
      for (const url of resourceUrls.values()) URL.revokeObjectURL(url)
      resourceUrls.clear()
      moduleInstances.clear()
      externalModules.clear()
      externalModulesPromise = undefined
    },
    async import(id) {
      await ensureRuntimeCompiler()
      await ensureExternalModules()
      return executeModule(id)
    },
  }

  async function ensureRuntimeCompiler(): Promise<void> {
    if (runtimeCompiler) return
    try {
      runtimeCompiler = readRuntimeCompiler()
      return
    } catch {
      // Runtime Compiler 由同一个 Resource Seed 中的 Core 资源按需加载。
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

  async function ensureExternalModules(): Promise<void> {
    if (externalModulesPromise) return externalModulesPromise
    externalModulesPromise = (async () => {
      const dependencyRecords = catalog.list().filter((record) => record.origin.kind === 'dependency')
      await Promise.all(
        dependencyRecords.map(async (record) => {
          const aliases = new Set<string>([record.id])
          if (typeof record.fields.moduleAlias === 'string') aliases.add(record.fields.moduleAlias)
          const specifier = typeof record.fields.moduleAlias === 'string' ? record.fields.moduleAlias : record.id
          if ([...aliases].some((alias) => externalModules.has(alias))) return
          const namespace = normalizeExternalNamespace((await import(specifier)) as Record<string, unknown>)
          for (const alias of aliases) externalModules.set(alias, namespace)
        }),
      )
    })()
    return externalModulesPromise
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
    const externalModule = externalModules.get(request.specifier)
    if (externalModule && request.userResourceId === null) return externalModule

    const targetId = resolveResourceRequest(request, originId)
    if (targetId) return executeModule(targetId, request.attributes)

    if (externalModule) return externalModule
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

    if (catalog.read(request.specifier)) return request.specifier
    return null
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

  return {
    list() {
      return effectiveRecords
    },
    read(id) {
      return recordsById.get(id) ?? null
    },
  }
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

function normalizeExternalNamespace(namespace: Record<string, unknown>): Record<string, unknown> {
  const defaultExport = namespace.default
  const normalized: Record<string, unknown> =
    (typeof defaultExport === 'object' && defaultExport !== null) || typeof defaultExport === 'function'
      ? Object.create(defaultExport)
      : {}
  Object.assign(normalized, namespace, { __esModule: true })
  return normalized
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
