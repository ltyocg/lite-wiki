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
  createModuleHotContext,
  createModuleHotState,
  type ModuleHotState,
  planModuleUpdate,
  type RuntimeModuleUpdate,
  type RuntimeModuleUpdateEvent
} from './hot.ts'
import {
  type ModuleRequest,
  rewriteDynamicImportExpressions,
  rewriteImportMetaExpressions,
  rewriteModuleRequests,
  runtimeBundleAttributeKey
} from './module-requests.ts'
import { createRuntimeWorker, type RuntimeWorker, type RuntimeWorkerBootstrapScript } from './worker.ts'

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
export * from './hot.ts'

export type RuntimeResourceCatalog = {
  list(): readonly ModuleResource[]
  read(id: string): ModuleResource | null
  resolve(specifier: string): ModuleResource | null
}

export type RuntimeModuleLoader = {
  readonly catalog: RuntimeResourceCatalog
  createResourceUrl(id: string): string
  dispose(): Promise<void>
  import(id: string): Promise<Record<string, unknown>>
  update(catalog: RuntimeResourceCatalog, options?: { invalidate?: readonly string[] }): Promise<RuntimeModuleUpdate>
  subscribe(
    listener: (event: RuntimeModuleUpdateEvent) => void | Promise<void>,
    options?: { signal?: AbortSignal }
  ): void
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
  bundleResourceId: string | null
  specifier: string
}

// 构建期把 import attributes 编码进 specifier：运行时 require 只有一个字符串参数，请求上下文只能随字符串传递。
const encodedRequestPrefix = 'litewiki-request:'

export function createRuntimeModuleLoader(
  catalog: RuntimeResourceCatalog,
  options: RuntimeModuleLoaderOptions = {}
): RuntimeModuleLoader {
  const moduleInstances = new Map<string, RuntimeModuleInstance>()
  const resourceUrls = new Map<string, string>()
  const stylesheetModules = new Map<string, CSSStyleSheet>()
  const roots = new Set<string>()
  const dependencies = new Map<string, Set<string>>()
  const requests = new Map<string, Map<string, { request: DecodedModuleRequest; target: string | null }>>()
  const hotStates = new Map<string, ModuleHotState>()
  const failedHotStates = new Map<string, ModuleHotState>()
  const hotData = new Map<string, Record<string, unknown>>()
  const moduleAttributes = new Map<string, Readonly<Record<string, unknown>>>()
  const listeners = new Set<(event: RuntimeModuleUpdateEvent) => void | Promise<void>>()
  const failedCleanups: Promise<void>[] = []
  let updateQueue: Promise<unknown> = Promise.resolve()
  let disposed = false
  let runtimeCompiler = options.runtimeCompiler
  let runtimeCompilerPromise: Promise<void> | undefined

  return {
    get catalog() {
      return catalog
    },
    createResourceUrl,
    async dispose() {
      if (disposed) return
      disposed = true
      for (const url of resourceUrls.values()) URL.revokeObjectURL(url)
      resourceUrls.clear()
      let cleanupError: unknown
      try {
        await disposeModuleInstances([...hotStates.keys()].reverse())
        await finishFailedCleanups()
      } catch (error) {
        cleanupError = error
      }
      moduleInstances.clear()
      hotStates.clear()
      failedHotStates.clear()
      hotData.clear()
      dependencies.clear()
      requests.clear()
      roots.clear()
      stylesheetModules.clear()
      listeners.clear()
      if (cleanupError) throw cleanupError
    },
    async import(id) {
      assertActive()
      roots.add(id)
      await ensureRuntimeCompiler()
      try {
        const exports = executeModule(id)
        await finishFailedCleanups()
        return exports
      } catch (error) {
        try {
          await finishFailedCleanups()
        } catch (cleanup) {
          throw new AggregateError([error, cleanup], `Runtime module execution and cleanup failed: ${id}`, {
            cause: cleanup
          })
        }
        throw error
      }
    },
    update(nextCatalog, updateOptions) {
      const result = updateQueue.then(() => applyUpdate(nextCatalog, updateOptions?.invalidate))
      updateQueue = result.catch(() => {})
      return result
    },
    subscribe(listener, options) {
      assertActive()
      if (options?.signal?.aborted) return
      listeners.add(listener)
      options?.signal?.addEventListener('abort', () => listeners.delete(listener), { once: true })
    }
  }

  function assertActive(): void {
    if (disposed) throw new Error('LiteWiki Runtime Module Loader has been disposed.')
  }

  async function notify(event: RuntimeModuleUpdateEvent): Promise<void> {
    for (const listener of [...listeners]) if (listeners.has(listener)) await listener(event)
  }

  async function finishFailedCleanups(): Promise<void> {
    const errors: unknown[] = []
    while (failedCleanups.length > 0) {
      const settled = await Promise.allSettled(failedCleanups.splice(0))
      for (const result of settled) if (result.status === 'rejected') errors.push(result.reason)
    }
    if (errors.length > 0) throw new AggregateError(errors, 'Runtime module cleanup failed.')
  }

  async function disposeModuleInstances(ids: readonly string[]): Promise<void> {
    const errors: unknown[] = []
    for (const id of ids) {
      const state = hotStates.get(id)
      state?.controller.abort()
      for (const dispose of state?.disposers ?? []) {
        try {
          await dispose(state!.data)
        } catch (error) {
          errors.push(error)
        }
      }
      hotStates.delete(id)
      moduleInstances.delete(id)
    }
    if (errors.length > 0) throw new AggregateError(errors, 'Runtime module cleanup failed.')
  }

  async function applyUpdate(
    nextCatalog: RuntimeResourceCatalog,
    invalidate: readonly string[] = []
  ): Promise<RuntimeModuleUpdate> {
    assertActive()
    const changed = new Set<string>(invalidate)
    for (const id of new Set([
      ...catalog.list().map((record) => record.id),
      ...nextCatalog.list().map((record) => record.id)
    ])) {
      const before = catalog.read(id)?.content
      const after = nextCatalog.read(id)?.content
      if (before?.data !== after?.data || before?.mimeType !== after?.mimeType) changed.add(id)
    }
    // 源码不变但别名或相对导入的目标变化，同样需要重新执行使用方。
    for (const [origin, entries] of requests) {
      for (const { request, target } of entries.values()) {
        const nextTarget = resolveResourceRequest(request, origin, nextCatalog)
        const deleted = target !== null && nextTarget === null && !nextCatalog.read(target)
        if (nextTarget !== target && !deleted) changed.add(origin)
      }
    }
    const compilerChanged = changed.has(runtimeCompilerResourceId) && !options.runtimeCompiler
    if (compilerChanged) {
      for (const id of new Set([...moduleInstances.keys(), ...failedHotStates.keys(), ...roots])) changed.add(id)
    }
    const previousStates = new Map([...failedHotStates, ...hotStates])
    const update = planModuleUpdate([...changed], dependencies, previousStates, roots)
    catalog = nextCatalog
    for (const id of changed) {
      const url = resourceUrls.get(id)
      if (url) URL.revokeObjectURL(url)
      resourceUrls.delete(id)
    }
    if (changed.size === 0) return update

    try {
      await notify({ ...update, phase: 'before' })
      await disposeModuleInstances([...update.invalidated].reverse())
      if (compilerChanged) {
        runtimeInitializationApi.clearRuntimeCompiler()
        runtimeCompiler = undefined
        runtimeCompilerPromise = undefined
      }
      if (update.invalidated.some((id) => previousStates.has(id) || roots.has(id))) await ensureRuntimeCompiler()
      await notify({ ...update, phase: 'reload' })
      // 从入口重新求值依赖图，未使用的资源只更新目录，不执行源码。
      for (const id of update.invalidated) {
        if ((roots.has(id) || previousStates.get(id)?.selfAccepted) && catalog.read(id)) {
          executeModule(id, moduleAttributes.get(id))
        }
      }
      for (const [id, state] of previousStates) {
        if (update.invalidated.includes(id)) {
          if (state.selfAccepted && state.selfCallback) await state.selfCallback(moduleInstances.get(id)?.exports)
          continue
        }
        for (const accepted of state.dependencies) {
          if (!accepted.ids.some((target) => update.invalidated.includes(target))) continue
          const modules = accepted.ids.map((target) =>
            catalog.read(target) ? executeModule(target, moduleAttributes.get(target)) : undefined
          )
          await accepted.callback(modules)
        }
      }
      await finishFailedCleanups()
      await notify({ ...update, phase: 'after' })
      failedHotStates.clear()
      return update
    } catch (error) {
      for (const id of update.invalidated) {
        const previous = previousStates.get(id)
        if (previous) failedHotStates.set(id, previous)
      }
      let failure = error
      try {
        await finishFailedCleanups()
      } catch (cleanup) {
        failure = new AggregateError([error, cleanup], 'Runtime update and cleanup failed.')
      }
      await notify({ ...update, phase: 'error', error: failure })
      throw failure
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
    assertActive()
    const existing = moduleInstances.get(id)
    if (existing) return existing.exports

    const record = readTextResource(catalog, id)
    dependencies.set(id, new Set())
    requests.set(id, new Map())
    moduleAttributes.set(id, attributes)
    const data = hotData.get(id) ?? {}
    hotData.set(id, data)
    const hotState = createModuleHotState(data)
    hotStates.set(id, hotState)
    const instance: RuntimeModuleInstance = {
      exports: {},
      state: 'loading'
    }
    // 先注册再执行：循环依赖的另一方会拿到这份尚未填充的 exports，与原生 ESM 的部分初始化语义一致。
    moduleInstances.set(id, instance)

    try {
      if (!isJavaScriptModule(record.content.mimeType)) {
        if (attributes.type === 'css') {
          if (record.content.mimeType !== 'text/css') {
            throw new Error(`Runtime resource is not a CSS stylesheet: ${id}`)
          }
          // 样式表模块自接收更新：文本变更只原地 replaceSync，不失效依赖方。
          hotState.selfAccepted = true
          hotState.disposers.push(() => blankStylesheetModule(id))
          instance.exports.__esModule = true
          instance.exports.default = createStylesheetModule(id, record.content.data)
          instance.state = 'loaded'
          return instance.exports
        }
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
        '__liteWikiMeta',
        source
      ) as (
        module: { exports: Record<string, unknown> },
        exports: Record<string, unknown>,
        require: (specifier: unknown, options?: unknown) => Record<string, unknown>,
        filename: string,
        dirname: string,
        dynamicImport: (specifier: unknown, options?: unknown) => Promise<Record<string, unknown>>,
        meta: { url: string; hot: ReturnType<typeof createModuleHotContext> }
      ) => void
      execute(module, module.exports, require, id, getResourceDirectory(id), dynamicImport, {
        url: id,
        hot: createModuleHotContext(hotState, (specifier) => {
          const target = resolveResourceRequest(decodeModuleRequest(specifier, undefined), id)
          if (!target) throw new Error(`Unable to resolve hot dependency: ${specifier} (from ${id})`)
          return target
        })
      })
      instance.exports = module.exports
      instance.state = 'loaded'
      return instance.exports
    } catch (error) {
      // 执行失败时丢弃半成品实例，下一次 import 会重新执行，而不是永远拿到损坏的 exports。
      moduleInstances.delete(id)
      hotState.controller.abort()
      for (const dispose of hotState.disposers) {
        const cleanup = Promise.resolve().then(() => dispose(hotState.data))
        failedCleanups.push(cleanup)
        void cleanup.catch(() => {})
      }
      hotStates.delete(id)
      throw error
    }
  }

  /** text/css 资源以 with { type: 'css' } 导入时作为样式表模块执行；同一资源始终复用同一份样式表，由使用方以 adoptedStyleSheets 挂载。 */
  function createStylesheetModule(id: string, cssText: string): CSSStyleSheet {
    let stylesheet = stylesheetModules.get(id)
    if (!(stylesheet instanceof CSSStyleSheet)) {
      stylesheet = new CSSStyleSheet()
      stylesheetModules.set(id, stylesheet)
    }
    stylesheet.replaceSync(cssText)
    return stylesheet
  }

  /** 失效或删除时清空内容，使用方挂载的引用随之失去样式；对象身份保持稳定，热更新重执行时原地刷新。 */
  function blankStylesheetModule(id: string): void {
    const stylesheet = stylesheetModules.get(id)
    if (stylesheet instanceof CSSStyleSheet) stylesheet.replaceSync('')
  }

  function requireModule(specifierValue: unknown, optionsValue: unknown, originId: string): Record<string, unknown> {
    const request = decodeModuleRequest(specifierValue, optionsValue)
    const targetId = resolveResourceRequest(request, originId)
    requests.get(originId)?.set(JSON.stringify(request), { request, target: targetId })
    if (targetId) dependencies.get(originId)?.add(targetId)
    if (targetId) return executeModule(targetId, request.attributes)

    throw new Error(`Unable to resolve runtime module "${request.specifier}" (from "${originId}").`)
  }

  async function importModule(
    specifierValue: unknown,
    optionsValue: unknown,
    originId: string
  ): Promise<Record<string, unknown>> {
    const request = decodeModuleRequest(specifierValue, optionsValue)
    if (request.bundleResourceId === null && isNativeModuleUrl(request.specifier)) {
      return (await import(request.specifier)) as Record<string, unknown>
    }
    return requireModule(specifierValue, optionsValue, originId)
  }

  function resolveResourceRequest(
    request: DecodedModuleRequest,
    originId: string,
    sourceCatalog: RuntimeResourceCatalog = catalog
  ): string | null {
    // 内容 Bundle 资源（with { bundle: 'components' | 'documents' }）不参与模块解析，ResourceId 由调用方直接指定。
    if (request.bundleResourceId !== null) {
      return request.bundleResourceId
    }

    if (request.specifier.startsWith('$:/')) {
      return request.specifier
    }

    if (isRelativeSpecifier(request.specifier)) {
      return resolveRelativeResourceId(sourceCatalog, originId, request.specifier, request.attributes.type === 'text')
    }

    const record = sourceCatalog.resolve(request.specifier)
    return record?.id ?? null
  }

  function createResourceUrl(id: string): string {
    assertActive()
    const existingUrl = resourceUrls.get(id)
    if (existingUrl) return existingUrl
    const record = readTextResource(catalog, id)
    const url = createBlobUrl(record.content.data, record.content.mimeType)
    resourceUrls.set(id, url)
    return url
  }
}

export function createRecordCatalog(
  records: readonly ModuleResource[],
  options?: { moduleAliases?: Readonly<Record<string, string>> }
): RuntimeResourceCatalog {
  const recordsById = new Map<string, ModuleResource>()
  const recordsBySpecifier = new Map<string, ModuleResource>()

  for (const record of records) {
    if (recordsById.has(record.id)) throw new Error('Duplicate runtime resource id: ' + record.id)
    recordsById.set(record.id, record)
    setRecordSpecifier(recordsBySpecifier, record.id, record)
  }

  const moduleAliases = options?.moduleAliases ?? {}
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

/** 主线程随 Worker 启动下发的模块目录；Worker 据此构建资源目录和模块加载器。 */
export type RuntimeModuleWorkerInitialization = {
  moduleAliases?: Readonly<Record<string, string>>
  records: readonly ModuleResource[]
}

export type RuntimeModuleWorkerInitializeMessage = RuntimeModuleWorkerInitialization & {
  type: 'initialize'
}

/** 主线程使用：创建模块 Worker 并在入口执行前原子地下发初始化消息，失败时清理已创建的 Worker。 */
export function createRuntimeModuleWorker(options: {
  bootstrapScripts?: readonly RuntimeWorkerBootstrapScript[]
  initialization: RuntimeModuleWorkerInitialization
  name: string
  workerSource: string
}): RuntimeWorker {
  const runtimeWorker = createRuntimeWorker(options)
  try {
    runtimeWorker.worker.postMessage({
      ...options.initialization,
      type: 'initialize'
    } satisfies RuntimeModuleWorkerInitializeMessage)
  } catch (error) {
    runtimeWorker.dispose()
    throw error
  }
  return runtimeWorker
}

/** Worker 侧使用：接收初始化消息并管理模块加载器的就绪状态。 */
export type RuntimeModuleWorkerRuntime = {
  /** 幂等初始化：构建目录和加载器后执行一次 setup，失败记为初始化错误。 */
  initialize(
    initialization: RuntimeModuleWorkerInitialization,
    setup: (loader: RuntimeModuleLoader) => Promise<void> | void
  ): void
  /** 未初始化时抛错；初始化失败时重复抛出同一错误。 */
  requireInitialized(): Promise<void>
}

export function createRuntimeModuleWorkerRuntime(): RuntimeModuleWorkerRuntime {
  let initializationPromise: Promise<void> | null = null
  let initializationError: unknown = null
  return {
    initialize(initialization, setup) {
      if (initializationPromise) return
      initializationPromise = (async () => {
        const loader = createRuntimeModuleLoader(
          createRecordCatalog(initialization.records, { moduleAliases: initialization.moduleAliases })
        )
        await setup(loader)
      })().catch((error: unknown) => {
        initializationError = error
      })
    },
    async requireInitialized() {
      if (!initializationPromise) throw new Error('Runtime module worker 尚未初始化。')
      await initializationPromise
      if (initializationError) throw initializationError
    }
  }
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
        bundleResourceId:
          typeof attributes[runtimeBundleAttributeKey] === 'string' && typeof request.specifier === 'string'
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
    bundleResourceId: typeof attributes[runtimeBundleAttributeKey] === 'string' ? specifier : null,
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
