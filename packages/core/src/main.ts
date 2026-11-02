import {
  defineSharedObjectKey,
  getOrCreateGlobalSharedObjectRegistry,
  runtimeApi,
  type RuntimeModuleLoader,
  type RuntimeModuleUpdateEvent,
  systemMainPath
} from '@lite-wiki/runtime'
import type { ApplicationHost } from './application.ts'
import { HtmlResourceStorePersistence, pruneHtmlRuntimeNodes, saveApplicationHtml } from './html.ts'
import { disposeLocalization, initializeLocalization, localization } from './i18n.ts'
import {
  assertPluginHtmlDefinition,
  assertPluginId,
  assertPluginManifest,
  PluginHost,
  type PluginHtmlDefinition,
  type PluginManifest,
  type PluginModule
} from './plugins.ts'
import { isPluginResourceBundle, type StoreReader } from './resources.ts'
import { applicationRuntimeContext, refreshApplicationRuntimeContext } from './runtime.ts'

export type ApplicationRuntime = {
  host: PluginHost
  plugins: readonly PluginManifest[]
  dispose(): Promise<void>
}

type ApplicationState = {
  current?: ApplicationRuntime & { unmount(preserveState?: boolean): Promise<void> }
  controller?: AbortController
  starting?: Promise<ApplicationRuntime>
  restarting: boolean
  shellStates: Map<string, Record<string, unknown>>
  shellDisposers: Map<string, () => void>
  errorNode?: HTMLElement
}

const applicationStateKey = defineSharedObjectKey<ApplicationState>('lite-wiki.application-lifecycle')
export const applicationCompositionResourceId = '$:/core/application.json'

export default function startApplication(): Promise<ApplicationRuntime> {
  const sharedObjects = getOrCreateGlobalSharedObjectRegistry()
  const state: ApplicationState = sharedObjects.get(applicationStateKey) ?? {
    restarting: false,
    shellStates: new Map(),
    shellDisposers: new Map()
  }
  sharedObjects.set(applicationStateKey, state)
  if (state.starting) return state.starting
  state.starting = Promise.resolve()
    .then(() => mountApplication(state))
    .finally(() => {
      state.starting = undefined
    })
  return state.starting
}

async function mountApplication(state: ApplicationState): Promise<ApplicationRuntime> {
  if (state.current) await state.current.unmount(true)
  refreshApplicationRuntimeContext()
  const { resourceStore, runtimeModuleLoader } = applicationRuntimeContext
  state.controller?.abort()
  state.controller = new AbortController()
  runtimeModuleLoader.subscribe((event) => handleApplicationUpdate(state, runtimeModuleLoader, event), {
    signal: state.controller.signal
  })
  state.errorNode?.remove()
  initializeLocalization()
  let definitions: readonly { manifest: PluginManifest; module: PluginModule }[]
  let htmlPlugins: readonly PluginHtmlDefinition[]
  try {
    definitions = await loadApplicationPlugins(resourceStore, runtimeModuleLoader)
    htmlPlugins = await loadPluginHtml(
      definitions.map((item) => item.manifest),
      runtimeModuleLoader
    )
  } catch (error) {
    disposeLocalization()
    throw error
  }
  const plugins = definitions.map((item) => item.manifest)
  const htmlPersistence = new HtmlResourceStorePersistence(resourceStore, htmlPlugins, document)
  const Controller = document.defaultView?.AbortController ?? AbortController
  const readyListeners = new Set<() => void>()
  let ready = false
  const applicationHost: ApplicationHost = {
    document,
    resourceStore,
    moduleLoader: runtimeModuleLoader,
    compiler: runtimeApi.readRuntimeCompiler(),
    localization,
    onReady(listener, options) {
      options?.signal?.throwIfAborted()
      if (ready) listener()
      else readyListeners.add(listener)
      const unsubscribe = () => {
        readyListeners.delete(listener)
      }
      options?.signal?.addEventListener('abort', unsubscribe, { once: true })
      return unsubscribe
    },
    saveHtml: (options) => saveApplicationHtml({ resourceStore, plugins: htmlPlugins, title: options?.title }),
    worker(pluginId, name) {
      const bundle = resourceStore
        .listBundles()
        .find((item) => isPluginResourceBundle(item) && item.manifest.id === pluginId)
      if (!bundle || !isPluginResourceBundle(bundle)) throw new Error('Worker plugin is not installed: ' + pluginId)
      const worker = bundle.manifest.workers.find((item) => item.name === name)
      if (!worker) throw new Error('Plugin Worker is not declared: ' + pluginId + '/' + name)
      return structuredClone(worker)
    }
  }
  const host = new PluginHost({
    application: applicationHost,
    requireShell: true,
    createAbortController: () => new Controller()
  })
  const shellController = new Controller()
  let disposed = false
  let shellCleanup: (() => void) | undefined
  const lifecycle: import('./application.ts').ApplicationShellContext['lifecycle'] = {
    reason: 'dispose',
    onDispose(cleanup) {
      shellCleanup = cleanup
    }
  }
  const runtime: ApplicationRuntime & { unmount(preserveState?: boolean): Promise<void> } = {
    host,
    plugins,
    async dispose() {
      const errors: unknown[] = []
      try {
        await runtime.unmount()
      } catch (error) {
        errors.push(error)
      }
      if (state.current === runtime || state.current === undefined) {
        for (const cleanup of state.shellDisposers.values()) {
          try {
            cleanup()
          } catch (error) {
            errors.push(error)
          }
        }
        state.shellDisposers.clear()
        state.shellStates.clear()
        state.controller?.abort()
        applicationRuntimeContext.hotUpdates.dispose()
        state.current = undefined
        try {
          await runtimeModuleLoader.dispose()
        } catch (error) {
          errors.push(error)
        }
      }
      if (errors.length) throw new AggregateError(errors, 'Application disposal failed.')
    },
    async unmount(preserveState = false) {
      if (disposed) return
      disposed = true
      lifecycle.reason = preserveState ? 'update' : 'dispose'
      ready = false
      readyListeners.clear()
      shellController.abort()
      const errors: unknown[] = []
      if (!preserveState) {
        try {
          shellCleanup?.()
        } catch (error) {
          errors.push(error)
        }
      }
      try {
        htmlPersistence.flush()
      } catch (error) {
        errors.push(error)
      }
      htmlPersistence.stop()
      try {
        await host.stop()
      } catch (error) {
        errors.push(error)
      }
      disposeLocalization()
      if (errors.length) throw new AggregateError(errors, 'Application unmount failed.')
    }
  }
  state.current = runtime
  try {
    htmlPersistence.start()
    for (const definition of definitions) host.register(definition.manifest, definition.module)
    await host.start()
    const { pluginId: shellId, shell } = host.requireShell()
    for (const [id, cleanup] of state.shellDisposers) {
      if (id !== shellId) {
        cleanup()
        state.shellDisposers.delete(id)
        state.shellStates.delete(id)
      }
    }
    pruneHtmlRuntimeNodes(document)
    const shellState = state.shellStates.get(shellId) ?? {}
    state.shellStates.set(shellId, shellState)
    await shell.mount({
      application: applicationHost,
      host: host.access,
      signal: shellController.signal,
      state: shellState,
      lifecycle
    })
    if (shellCleanup) state.shellDisposers.set(shellId, shellCleanup)
    htmlPersistence.flush()
    state.restarting = false
    ready = true
    for (const listener of [...readyListeners]) listener()
    readyListeners.clear()
    return runtime
  } catch (error) {
    let cleanupError: unknown
    try {
      await runtime.unmount()
    } catch (failure) {
      cleanupError = failure
    }
    state.current = undefined
    if (cleanupError) throw new AggregateError([error, cleanupError], String(error), { cause: error })
    throw error
  }
}

async function loadApplicationPlugins(
  resourceStore: StoreReader,
  loader: RuntimeModuleLoader
): Promise<readonly { manifest: PluginManifest; module: PluginModule }[]> {
  const configuration = resourceStore.getResource(applicationCompositionResourceId)
  if (!configuration || configuration.content.mimeType !== 'application/json')
    throw new Error('Application composition is missing.')
  const composition = JSON.parse(configuration.content.data) as { plugins?: unknown }
  if (!Array.isArray(composition.plugins)) throw new Error('Application composition plugins must be an array.')
  const manifests = new Map<string, PluginManifest>()
  for (const bundle of resourceStore.listBundles()) {
    if (!isPluginResourceBundle(bundle)) continue
    assertPluginManifest(bundle.manifest)
    if (manifests.has(bundle.manifest.id)) throw new Error('Duplicate Plugin Manifest: ' + bundle.manifest.id)
    manifests.set(bundle.manifest.id, bundle.manifest)
  }
  const selected = new Set<string>()
  for (const id of composition.plugins) {
    assertPluginId(id)
    if (selected.has(id)) throw new Error('Duplicate enabled plugin: ' + id)
    if (!manifests.has(id)) throw new Error('Enabled plugin is not installed: ' + id)
    selected.add(id)
  }
  const definitions = []
  for (const id of [...selected].sort()) {
    const manifest = manifests.get(id)!
    const module = (await loader.import(manifest.entry)) as { default?: PluginModule }
    if (!module.default) throw new Error('Plugin entry has no default description: ' + manifest.entry)
    definitions.push({ manifest, module: module.default })
  }
  return definitions
}

async function loadPluginHtml(
  manifests: readonly PluginManifest[],
  loader: RuntimeModuleLoader
): Promise<readonly PluginHtmlDefinition[]> {
  const definitions: PluginHtmlDefinition[] = []
  for (const manifest of manifests) {
    if (!manifest.html) continue
    const module = (await loader.import(manifest.html)) as {
      default: import('./plugins.ts').PluginHtmlRenderer
    }
    const definition = { id: manifest.id, html: module.default }
    assertPluginHtmlDefinition(definition)
    definitions.push(definition)
  }
  return definitions
}

async function handleApplicationUpdate(
  state: ApplicationState,
  loader: RuntimeModuleLoader,
  event: RuntimeModuleUpdateEvent
): Promise<void> {
  if (event.phase === 'before') {
    state.restarting =
      state.restarting || event.unaccepted.length > 0 || event.changed.includes(applicationCompositionResourceId)
    if (state.restarting) {
      await state.current?.unmount(true)
      state.current = undefined
    }
    return
  }
  if (event.phase === 'error') {
    state.current?.host.diagnostics.report({
      code: 'runtime-hot-update-failed',
      message: String(event.error),
      details: event.error,
      severity: 'error',
      source: 'lite-wiki.runtime'
    })
    console.error('LiteWiki hot update failed:', event.error)
    state.errorNode?.remove()
    const node = document.createElement('pre')
    node.dataset.liteWiki = 'runtime-error'
    node.textContent = `Hot update failed. It will retry after the resources are fixed.\n${String(event.error)}`
    document.body.append(node)
    state.errorNode = node
    return
  }
  if (event.phase === 'reload') {
    if (!state.restarting) return
    const module = await loader.import(systemMainPath)
    if (typeof module.default !== 'function')
      throw new Error('Core entry must default-export an application startup function.')
    await module.default()
    return
  }
  if (event.phase === 'after') {
    if (state.restarting) {
      const entry = await loader.import(systemMainPath)
      await (entry.default as typeof startApplication)()
    }
    state.errorNode?.remove()
  }
}
