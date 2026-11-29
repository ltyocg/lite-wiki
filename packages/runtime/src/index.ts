// LiteWiki 共享 Runtime Module Loader；Boot、Core Platform 和 Preview Worker 共用。
import {
  isTextMimeType,
  type ModuleResource,
  type RuntimeCompiler,
  runtimeCompilerResourceId,
  type RuntimeCompilerTransformOptions
} from './bridge.ts'
import { runtimeApi, runtimeInitializationApi } from './global.ts'
import {
  type ModuleHotState,
  planModuleUpdate,
  RuntimeHotContext,
  type RuntimeModuleUpdate,
  type RuntimeModuleUpdateEvent
} from './hot.ts'
import {
  type ModuleRequest,
  rewriteDynamicImportExpressions,
  rewriteImportMetaExpressions,
  rewriteModuleRequests,
  runtimeResolverAttributeKey
} from './module-requests.ts'

export * from './bridge.ts'
export {
  defineSharedKey,
  getSharedSingletons,
  runtimeApi,
  runtimeGlobalSymbolDescription,
  type RuntimeApi,
  type SharedKey,
  type SharedSingletons
} from './global.ts'
export * from './module-requests.ts'
export * from './hot.ts'

export type RuntimeResourceCatalog = {
  list(): readonly ModuleResource[]
  read(id: string): ModuleResource | null
  resolve(specifier: string): ModuleResource | null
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
  directResourceId: string | null
  specifier: string
}

// 构建期把 import attributes 编码进 specifier：运行时 require 只有一个字符串参数，请求上下文只能随字符串传递。
const encodedRequestPrefix = 'litewiki-request:'

export class RuntimeModuleLoader {
  readonly #options: RuntimeModuleLoaderOptions
  #catalog: RuntimeResourceCatalog
  #parent: RuntimeModuleLoader | undefined
  readonly #moduleInstances = new Map<string, RuntimeModuleInstance>()
  readonly #resourceUrls = new Map<string, string>()
  readonly #stylesheetModules = new Map<string, CSSStyleSheet>()
  readonly #roots = new Set<string>()
  readonly #dependencies = new Map<string, Set<string>>()
  readonly #requests = new Map<string, Map<string, { request: DecodedModuleRequest; target: string | null }>>()
  readonly #hotStates = new Map<string, ModuleHotState>()
  readonly #failedHotStates = new Map<string, ModuleHotState>()
  readonly #hotData = new Map<string, Record<string, unknown>>()
  readonly #moduleAttributes = new Map<string, Readonly<Record<string, unknown>>>()
  readonly #listeners = new Set<(event: RuntimeModuleUpdateEvent) => void | Promise<void>>()
  readonly #failedCleanups: Promise<void>[] = []
  #updateQueue: Promise<unknown> = Promise.resolve()
  #disposed = false
  #runtimeCompiler: RuntimeCompiler | undefined
  #runtimeCompilerPromise: Promise<void> | undefined

  constructor(catalog: RuntimeResourceCatalog, options: RuntimeModuleLoaderOptions = {}) {
    this.#catalog = catalog
    this.#options = options
    this.#runtimeCompiler = options.runtimeCompiler
  }

  get catalog(): RuntimeResourceCatalog {
    return this.#catalog
  }

  /** 本地资源独立求值。外部模块复用父加载器中的实例，释放作用域时仍由父加载器持有。 */
  createScope(catalog: RuntimeResourceCatalog): RuntimeModuleLoader {
    this.#assertActive()
    const scope = new RuntimeModuleLoader(catalog)
    scope.#parent = this
    return scope
  }

  createResourceUrl(id: string): string {
    this.#assertActive()
    if (this.#parent && !this.#catalog.read(id)) return this.#parent.createResourceUrl(id)
    const existingUrl = this.#resourceUrls.get(id)
    if (existingUrl) return existingUrl
    const record = readTextResource(this.#catalog, id)
    const url = createBlobUrl(record.content.data, record.content.mimeType)
    this.#resourceUrls.set(id, url)
    return url
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return
    this.#disposed = true
    for (const url of this.#resourceUrls.values()) URL.revokeObjectURL(url)
    this.#resourceUrls.clear()
    let cleanupError: unknown
    try {
      await this.#disposeModuleInstances([...this.#hotStates.keys()].reverse())
      await this.#finishFailedCleanups()
    } catch (error) {
      cleanupError = error
    }
    this.#moduleInstances.clear()
    this.#hotStates.clear()
    this.#failedHotStates.clear()
    this.#hotData.clear()
    this.#dependencies.clear()
    this.#requests.clear()
    this.#roots.clear()
    this.#stylesheetModules.clear()
    this.#listeners.clear()
    if (cleanupError) throw cleanupError
  }

  async import(id: string): Promise<Record<string, unknown>> {
    this.#assertActive()
    this.#roots.add(id)
    await this.#ensureRuntimeCompiler()
    try {
      const exports = this.#executeModule(id)
      await this.#finishFailedCleanups()
      return exports
    } catch (error) {
      try {
        await this.#finishFailedCleanups()
      } catch (cleanup) {
        throw new AggregateError([error, cleanup], `Runtime module execution and cleanup failed: ${id}`, {
          cause: cleanup
        })
      }
      throw error
    }
  }

  update(
    nextCatalog: RuntimeResourceCatalog,
    options?: { invalidate?: readonly string[] }
  ): Promise<RuntimeModuleUpdate> {
    const result = this.#updateQueue.then(() => this.#applyUpdate(nextCatalog, options?.invalidate))
    this.#updateQueue = result.catch(() => {})
    return result
  }

  subscribe(
    listener: (event: RuntimeModuleUpdateEvent) => void | Promise<void>,
    options?: { signal?: AbortSignal }
  ): void {
    this.#assertActive()
    if (options?.signal?.aborted) return
    this.#listeners.add(listener)
    options?.signal?.addEventListener('abort', () => this.#listeners.delete(listener), { once: true })
  }

  #assertActive(): void {
    if (this.#disposed) throw new Error('LiteWiki Runtime Module Loader has been disposed.')
  }

  async #notify(event: RuntimeModuleUpdateEvent): Promise<void> {
    for (const listener of this.#listeners) await listener(event)
  }

  async #finishFailedCleanups(): Promise<void> {
    const errors: unknown[] = []
    while (this.#failedCleanups.length > 0) {
      const settled = await Promise.allSettled(this.#failedCleanups.splice(0))
      for (const result of settled) if (result.status === 'rejected') errors.push(result.reason)
    }
    if (errors.length > 0) throw new AggregateError(errors, 'Runtime module cleanup failed.')
  }

  /** 拆除模块实例：中止热更新信号、注销实例与热状态，返回延迟执行的 disposer 清理 Promise。 */
  #teardownModuleInstance(id: string): Promise<void>[] {
    const state = this.#hotStates.get(id)
    this.#moduleInstances.delete(id)
    if (!state) return []
    state.controller.abort()
    this.#hotStates.delete(id)
    return state.disposers.map((dispose) => Promise.resolve().then(() => dispose(state.data)))
  }

  async #disposeModuleInstances(ids: readonly string[]): Promise<void> {
    const errors: unknown[] = []
    for (const id of ids)
      for (const cleanup of this.#teardownModuleInstance(id)) {
        try {
          await cleanup
        } catch (error) {
          errors.push(error)
        }
      }
    if (errors.length > 0) throw new AggregateError(errors, 'Runtime module cleanup failed.')
  }

  /** 清理既无实例也不在目录里的模块遗留状态：失效边、请求记录、热数据、入口与失败回滚状态。 */
  #pruneStaleModuleState(): void {
    for (const id of new Set<string>([
      ...this.#dependencies.keys(),
      ...this.#failedHotStates.keys(),
      ...this.#hotData.keys(),
      ...this.#moduleAttributes.keys(),
      ...this.#requests.keys(),
      ...this.#roots
    ])) {
      if (this.#moduleInstances.has(id) || this.#catalog.read(id)) continue
      this.#dependencies.delete(id)
      this.#failedHotStates.delete(id)
      this.#hotData.delete(id)
      this.#moduleAttributes.delete(id)
      this.#requests.delete(id)
      this.#roots.delete(id)
    }
  }

  async #applyUpdate(
    nextCatalog: RuntimeResourceCatalog,
    invalidate: readonly string[] = []
  ): Promise<RuntimeModuleUpdate> {
    this.#assertActive()
    const changed = new Set<string>(invalidate)
    for (const id of new Set([
      ...this.#catalog.list().map((record) => record.id),
      ...nextCatalog.list().map((record) => record.id)
    ])) {
      const before = this.#catalog.read(id)?.content
      const after = nextCatalog.read(id)?.content
      if (before?.data !== after?.data || before?.mimeType !== after?.mimeType) changed.add(id)
    }
    // 源码不变但别名或相对导入的目标变化，同样需要重新执行使用方。
    for (const [origin, entries] of this.#requests) {
      for (const { request, target } of entries.values()) {
        const nextTarget = this.#resolverResourceRequest(request, origin, nextCatalog)
        const deleted = target !== null && nextTarget === null && !nextCatalog.read(target)
        if (nextTarget !== target && !deleted) changed.add(origin)
      }
    }
    const compilerChanged = changed.has(runtimeCompilerResourceId) && !this.#options.runtimeCompiler
    if (compilerChanged)
      for (const id of new Set([...this.#moduleInstances.keys(), ...this.#failedHotStates.keys(), ...this.#roots]))
        changed.add(id)
    const previousStates = new Map([...this.#failedHotStates, ...this.#hotStates])
    const update = planModuleUpdate([...changed], this.#dependencies, previousStates, this.#roots)
    this.#catalog = nextCatalog
    for (const id of changed) {
      const url = this.#resourceUrls.get(id)
      if (url) URL.revokeObjectURL(url)
      this.#resourceUrls.delete(id)
    }
    if (changed.size === 0) return update

    try {
      await this.#notify({ ...update, phase: 'before' })
      await this.#disposeModuleInstances([...update.invalidated].reverse())
      if (compilerChanged) {
        runtimeInitializationApi.clear()
        this.#runtimeCompiler = undefined
        this.#runtimeCompilerPromise = undefined
      }
      if (update.invalidated.some((id) => previousStates.has(id) || this.#roots.has(id)))
        await this.#ensureRuntimeCompiler()
      await this.#notify({ ...update, phase: 'reload' })
      // 从入口重新求值依赖图，未使用的资源只更新目录，不执行源码。
      for (const id of update.invalidated) {
        if ((this.#roots.has(id) || previousStates.get(id)?.selfAccepted) && this.#catalog.read(id)) {
          this.#executeModule(id, this.#moduleAttributes.get(id))
        }
      }
      for (const [id, state] of previousStates) {
        if (update.invalidated.includes(id)) {
          if (state.selfAccepted && state.selfCallback) await state.selfCallback(this.#moduleInstances.get(id)?.exports)
          continue
        }
        for (const accepted of state.dependencies) {
          if (!update.invalidated.includes(accepted.id)) continue
          const module = this.#catalog.read(accepted.id)
            ? this.#executeModule(accepted.id, this.#moduleAttributes.get(accepted.id))
            : undefined
          await accepted.callback(module)
        }
      }
      await this.#finishFailedCleanups()
      await this.#notify({ ...update, phase: 'after' })
      this.#failedHotStates.clear()
      return update
    } catch (error) {
      for (const id of update.invalidated) {
        const previous = previousStates.get(id)
        if (previous) this.#failedHotStates.set(id, previous)
      }
      let failure = error
      try {
        await this.#finishFailedCleanups()
      } catch (cleanup) {
        failure = new AggregateError([error, cleanup], 'Runtime update and cleanup failed.')
      }
      await this.#notify({ ...update, phase: 'error', error: failure })
      throw failure
    } finally {
      // 每轮更新收尾清理：失效图按当前目录与存活实例收缩，删除的资源不再参与后续传播。
      this.#pruneStaleModuleState()
    }
  }

  async #ensureRuntimeCompiler(): Promise<void> {
    if (this.#runtimeCompiler) return
    if (this.#parent) {
      await this.#parent.#ensureRuntimeCompiler()
      this.#runtimeCompiler = this.#parent.#runtimeCompiler
      return
    }
    try {
      this.#runtimeCompiler = runtimeApi.readRuntimeCompiler()
      return
    } catch {
      // Core 资源可能已在同一页面发布过编译器；读不到才需要从 Resource Bundle 拉取并执行。
    }

    // 并发 import 共享同一次加载，避免重复执行编译器模块。
    if (this.#runtimeCompilerPromise) return this.#runtimeCompilerPromise
    this.#runtimeCompilerPromise = (async () => {
      const record = this.#catalog.read(runtimeCompilerResourceId)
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
        this.#runtimeCompiler = runtimeApi.readRuntimeCompiler()
      } catch (error) {
        throw new Error(`LiteWiki Runtime Compiler is not registered: ${runtimeCompilerResourceId}`, { cause: error })
      }
    })()
    return this.#runtimeCompilerPromise
  }

  #executeModule(id: string, attributes: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
    this.#assertActive()
    if (this.#parent && !this.#catalog.read(id)) return this.#parent.#executeModule(id, attributes)
    const existing = this.#moduleInstances.get(id)
    if (existing) return existing.exports
    const record = readTextResource(this.#catalog, id)
    this.#dependencies.set(id, new Set())
    this.#requests.set(id, new Map())
    this.#moduleAttributes.set(id, attributes)
    const data = this.#hotData.get(id) ?? {}
    this.#hotData.set(id, data)
    const hotState: ModuleHotState = {
      controller: new AbortController(),
      data,
      disposers: [],
      selfAccepted: false,
      dependencies: []
    }
    this.#hotStates.set(id, hotState)
    const instance: RuntimeModuleInstance = {
      exports: {},
      state: 'loading'
    }
    // 先注册再执行：循环依赖的另一方会拿到这份尚未填充的 exports，与原生 ESM 的部分初始化语义一致。
    this.#moduleInstances.set(id, instance)
    try {
      if (!isJavaScriptModule(record.content.mimeType)) {
        if (attributes.type === 'css') {
          if (record.content.mimeType !== 'text/css') throw new Error(`Runtime resource is not a CSS stylesheet: ${id}`)
          // 样式表模块自接收更新：文本变更只原地 replaceSync，不失效依赖方。
          hotState.selfAccepted = true
          hotState.disposers.push(() => this.#blankStylesheetModule(id))
          instance.exports.__esModule = true
          instance.exports.default = this.#createStylesheetModule(id, record.content.data)
          instance.state = 'loaded'
          return instance.exports
        }
        instance.exports.__esModule = true
        instance.exports.default = parseImportedResource(record, attributes)
        instance.state = 'loaded'
        return instance.exports
      }
      const source = prepareRuntimeModuleSource(record.content.data, id, this.#runtimeCompiler!)
      const module = { exports: instance.exports }
      const require = (specifier: unknown, options?: unknown) => this.#requireModule(specifier, options, id)
      const dynamicImport = (specifier: unknown, options?: unknown) => this.#importModule(specifier, options, id)
      const execute = new Function(
        'module',
        'exports',
        'require',
        '__filename',
        '__dirname',
        '__liteWikiImport',
        '__liteWikiMeta',
        source
      ) as (
        module: { exports: Record<string, unknown> },
        exports: Record<string, unknown>,
        require: (specifier: unknown, options?: unknown) => Record<string, unknown>,
        filename: string,
        dirname: string,
        dynamicImport: (specifier: unknown, options?: unknown) => Promise<Record<string, unknown>>,
        meta: { url: string; hot: RuntimeHotContext }
      ) => void
      execute(module, module.exports, require, id, getResourceDirectory(id), dynamicImport, {
        url: id,
        hot: new RuntimeHotContext(hotState, (specifier) => {
          const target = this.#resolverResourceRequest(decodeModuleRequest(specifier, undefined), id)
          if (!target) throw new Error(`Unable to resolve hot dependency: ${specifier} (from ${id})`)
          return target
        })
      })
      instance.exports = module.exports
      instance.state = 'loaded'
      return instance.exports
    } catch (error) {
      // 执行失败时丢弃半成品实例，下一次 import 会重新执行，而不是永远拿到损坏的 exports。
      for (const cleanup of this.#teardownModuleInstance(id)) {
        this.#failedCleanups.push(cleanup)
        void cleanup.catch(() => {})
      }
      throw error
    }
  }

  /** text/css 资源以 with { type: 'css' } 导入时作为样式表模块执行；同一资源始终复用同一份样式表，由使用方以 adoptedStyleSheets 挂载。 */
  #createStylesheetModule(id: string, cssText: string): CSSStyleSheet {
    let stylesheet = this.#stylesheetModules.get(id)
    if (!(stylesheet instanceof CSSStyleSheet)) {
      stylesheet = new CSSStyleSheet()
      this.#stylesheetModules.set(id, stylesheet)
    }
    stylesheet.replaceSync(cssText)
    return stylesheet
  }

  /** 失效或删除时清空内容，使用方挂载的引用随之失去样式；对象身份保持稳定，热更新重执行时原地刷新。 */
  #blankStylesheetModule(id: string): void {
    const stylesheet = this.#stylesheetModules.get(id)
    if (stylesheet instanceof CSSStyleSheet) stylesheet.replaceSync('')
  }

  #requireModule(specifierValue: unknown, optionsValue: unknown, originId: string): Record<string, unknown> {
    const request = decodeModuleRequest(specifierValue, optionsValue)
    const targetId = this.#resolverResourceRequest(request, originId)
    this.#requests.get(originId)?.set(JSON.stringify(request), { request, target: targetId })
    if (targetId) this.#dependencies.get(originId)?.add(targetId)
    if (targetId) return this.#executeModule(targetId, request.attributes)
    throw new Error(`Unable to resolve runtime module "${request.specifier}" (from "${originId}").`)
  }

  async #importModule(
    specifierValue: unknown,
    optionsValue: unknown,
    originId: string
  ): Promise<Record<string, unknown>> {
    const request = decodeModuleRequest(specifierValue, optionsValue)
    if (request.directResourceId === null && isNativeModuleUrl(request.specifier)) {
      return (await import(request.specifier)) as Record<string, unknown>
    }
    return this.#requireModule(specifierValue, optionsValue, originId)
  }

  #resolverResourceRequest(
    request: DecodedModuleRequest,
    originId: string,
    sourceCatalog?: RuntimeResourceCatalog
  ): string | null {
    const catalog = sourceCatalog ?? this.#catalog
    // 带 resolver attribute 的请求（with { resolver: '<名称>' }）不参与模块解析，说明符本身就是目标 ResourceId。
    if (request.directResourceId !== null) {
      return request.directResourceId
    }

    if (request.specifier.startsWith('$:/')) {
      return request.specifier
    }

    const target = isRelativeSpecifier(request.specifier)
      ? resolveRelativeResourceId(catalog, originId, request.specifier, request.attributes.type === 'text')
      : (catalog.resolve(request.specifier)?.id ?? null)
    return target ?? (this.#parent ? this.#parent.#resolverResourceRequest(request, originId) : null)
  }
}

export function createRecordCatalog(
  records: readonly ModuleResource[],
  moduleAliases: Readonly<Record<string, string>> = {}
): RuntimeResourceCatalog {
  const recordsById = new Map<string, ModuleResource>()
  const recordsBySpecifier = new Map<string, ModuleResource>()

  for (const record of records) {
    if (recordsById.has(record.id)) throw new Error('Duplicate runtime resource id: ' + record.id)
    recordsById.set(record.id, record)
    setRecordSpecifier(recordsBySpecifier, record.id, record)
  }

  for (const [moduleAlias, resourceId] of Object.entries(moduleAliases)) {
    const record = recordsById.get(resourceId)
    if (record) setRecordSpecifier(recordsBySpecifier, moduleAlias, record)
  }

  return {
    list() {
      return records
    },
    read(id) {
      return recordsById.get(id) ?? null
    },
    resolve(specifier) {
      return recordsBySpecifier.get(specifier) ?? null
    }
  }
}

/** 目录候选资源：最小资源形状上携带可选 readonly 标记，按“可写覆盖只读”选择生效版本。 */
export type RecordCatalogCandidate = ModuleResource & { readonly?: boolean }

/** 模块别名来源：携带可选 moduleAliases 的条目，通常是已展开的 Bundle。 */
export type ModuleAliasSource = { moduleAliases?: Readonly<Record<string, string>> }

/**
 * 从候选资源构建目录：合并各来源的模块别名（同一别名指向不同 ResourceId 时抛错），
 * 按可写覆盖只读选择生效版本，并浅拷贝 content 隔离调用方后续对输入的改动。
 */
export function createRecordCatalogFrom(
  resources: readonly RecordCatalogCandidate[],
  aliasSources: readonly ModuleAliasSource[] = []
): RuntimeResourceCatalog {
  const moduleAliases: Record<string, string> = {}
  for (const source of aliasSources)
    for (const [alias, id] of Object.entries(source.moduleAliases ?? {})) {
      if (Object.hasOwn(moduleAliases, alias) && moduleAliases[alias] !== id)
        throw new Error('Module alias conflict: ' + alias)
      moduleAliases[alias] = id
    }

  const effective = new Map<string, RecordCatalogCandidate>()
  for (const resource of resources) {
    const existing = effective.get(resource.id)
    if (!existing || (existing.readonly && !resource.readonly)) effective.set(resource.id, resource)
  }

  return createRecordCatalog(
    [...effective.values()].map(({ id, content }) => ({ id, content: { ...content } })),
    moduleAliases
  )
}

function setRecordSpecifier(
  recordsBySpecifier: Map<string, ModuleResource>,
  specifier: string,
  record: ModuleResource
): void {
  const existing = recordsBySpecifier.get(specifier)
  if (existing && existing.id !== record.id) {
    throw new Error(`Runtime module specifier conflict: ${specifier} points to both ${existing.id} and ${record.id}`)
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
        directResourceId:
          typeof attributes[runtimeResolverAttributeKey] === 'string' && typeof request.specifier === 'string'
            ? request.specifier
            : null,
        specifier: typeof request.specifier === 'string' ? request.specifier : specifier
      }
    } catch {
      throw new Error(`Invalid LiteWiki module request encoding: ${specifier}`)
    }
  }

  const attributes = readImportAttributes(optionsValue)
  return {
    attributes,
    directResourceId: typeof attributes[runtimeResolverAttributeKey] === 'string' ? specifier : null,
    specifier
  }
}

function prepareRuntimeModuleSource(source: string, originId: string, compiler: RuntimeCompiler): string {
  const dynamicSource = rewriteDynamicImportExpressions(
    rewriteImportMetaExpressions(source, '__liteWikiMeta'),
    (expression) => {
      const options = expression.optionsSource ?? 'undefined'
      return `__liteWikiImport(${expression.argumentSource}, ${options})`
    }
  )
  const normalizedAttributes = rewriteModuleRequests(
    dynamicSource,
    (request) => (request.attributeEntries.length === 0 ? null : encodeModuleRequest(request)),
    { removeAllAttributes: true }
  )
  try {
    const options: RuntimeCompilerTransformOptions = {
      filePath: originId,
      jsxRuntime: 'automatic',
      production: true,
      transforms: ['typescript', 'jsx', 'imports']
    }
    return compiler.transform(normalizedAttributes, options)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`Failed to compile runtime module: ${originId}\n${detail}`, { cause: error })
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

function readTextResource(catalog: RuntimeResourceCatalog, id: string): ModuleResource {
  const record = catalog.read(id)
  if (!record) throw new Error(`Runtime resource not found: ${id}`)
  if (!isTextMimeType(record.content.mimeType)) throw new Error(`Runtime resource is not a text resource: ${id}`)
  return record
}

function parseImportedResource(record: ModuleResource, attributes: Readonly<Record<string, unknown>>): unknown {
  if (record.content.mimeType === 'application/json' && attributes.type === 'json') {
    try {
      return JSON.parse(record.content.data)
    } catch (error) {
      throw new Error(`Failed to parse JSON resource: ${record.id}`, { cause: error })
    }
  }
  if (attributes.type === 'text' || (record.content.mimeType === 'text/plain' && attributes.type === 'text/plain')) {
    return record.content.data
  }
  throw new Error(`Runtime resource is missing a supported import attribute: ${record.id}`)
}

function resolveRelativeResourceId(
  catalog: RuntimeResourceCatalog,
  originId: string,
  specifier: string,
  asText = false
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
    ...(!asText && baseId.endsWith('.module.css') ? [`${baseId}.js`] : []),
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
    mimeType === 'text/typescript' ||
    mimeType === 'text/tsx' ||
    mimeType === 'text/jsx'
  )
}

function createBlobUrl(source: string, mimeType: string): string {
  return URL.createObjectURL(new Blob([source], { type: mimeType }))
}
