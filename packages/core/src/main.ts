import {
  defineSharedObjectKey,
  getOrCreateGlobalSharedObjectRegistry,
  isTextMimeType,
  runtimeApi,
  type RuntimeModuleLoader,
  type RuntimeModuleUpdateEvent,
  systemMainPath,
} from '@lite-wiki/runtime'
import type { ApplicationHost } from './application.ts'
import { HtmlResourceStorePersistence, pruneHtmlRuntimeNodes, saveApplicationHtml } from './html.ts'
import { disposeLocalization, initializeLocalization, localization } from './i18n.ts'
import {
  assertPluginId,
  assertPluginManifest,
  assertPluginHtmlContributions,
  type PluginManifest,
  type PluginModule,
  type PluginHtmlDefinition,
  PluginHost,
} from './plugins.ts'
import { isPluginResourceBundle, type StoreReader } from './resources.ts'
import { applicationRuntimeContext, refreshApplicationRuntimeContext } from './runtime.ts'

export type ApplicationRuntime = {
  host: PluginHost
  plugins: readonly PluginManifest[]
  dispose(): Promise<void>
  refreshStyles(ids: readonly string[]): void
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
    shellDisposers: new Map(),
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
    signal: state.controller.signal,
  })
  state.errorNode?.remove()
  initializeLocalization()
  let definitions: readonly { manifest: PluginManifest; module: PluginModule }[]
  let htmlPlugins: readonly PluginHtmlDefinition[]
  try {
    definitions = await loadApplicationPlugins(resourceStore, runtimeModuleLoader)
    htmlPlugins = await loadPluginHtml(
      definitions.map((item) => item.manifest),
      runtimeModuleLoader,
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
    },
  }
  const host = new PluginHost({
    application: applicationHost,
    requireShell: true,
    createAbortController: () => new Controller(),
  })
  const shellController = new Controller()
  let assets: Awaited<ReturnType<typeof loadApplicationAssets>> | undefined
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
    refreshStyles: (ids) => assets?.refreshStyles(ids),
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
      assets?.dispose()
      disposeLocalization()
      if (errors.length) throw new AggregateError(errors, 'Application unmount failed.')
    }
  }
  state.current = runtime
  try {
    htmlPersistence.start()
    assets = await loadApplicationAssets(plugins, resourceStore, runtimeModuleLoader)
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
      lifecycle,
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
  loader: RuntimeModuleLoader,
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
  loader: RuntimeModuleLoader,
): Promise<readonly PluginHtmlDefinition[]> {
  const definitions: PluginHtmlDefinition[] = []
  for (const manifest of manifests) {
    if (!manifest.html) continue
    const module = (await loader.import(manifest.html)) as {
      default: readonly import('./plugins.ts').PluginHtmlContribution[]
    }
    const definition = { id: manifest.id, html: module.default }
    assertPluginHtmlContributions(definition)
    definitions.push(definition)
  }
  return definitions
}

async function handleApplicationUpdate(
  state: ApplicationState,
  loader: RuntimeModuleLoader,
  event: RuntimeModuleUpdateEvent,
): Promise<void> {
  if (event.phase === 'before') {
    const scriptChanged = state.current?.plugins.some((plugin) =>
      plugin.assets?.some((asset) => asset.kind === 'classic-script' && event.changed.includes(asset.path))
    )
    state.restarting =
      state.restarting ||
      event.unaccepted.length > 0 ||
      scriptChanged === true ||
      event.changed.includes(applicationCompositionResourceId)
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
      source: 'lite-wiki.runtime',
    })
    console.error('LiteWiki 热更新失败：', event.error)
    state.errorNode?.remove()
    const node = document.createElement('pre')
    node.dataset.liteWiki = 'runtime-error'
    node.textContent = `热更新失败，修复资源后会再次尝试。\n${String(event.error)}`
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
    state.current?.refreshStyles(event.changed)
    state.errorNode?.remove()
  }
}

async function loadApplicationAssets(
  plugins: readonly PluginManifest[],
  resourceStore: StoreReader,
  runtimeModuleLoader: RuntimeModuleLoader
): Promise<{ dispose(): void; refreshStyles(ids: readonly string[]): void }> {
  const nodes: HTMLElement[] = []
  const styles = new Map<string, HTMLLinkElement>()
  try {
    for (const plugin of plugins) {
      for (const asset of plugin.assets ?? []) {
        const pluginPrefix = `$:/plugins/${plugin.id}/`
        if (!asset.path.startsWith(pluginPrefix)) {
          throw new Error(`Asset does not belong to plugin ${plugin.id}: ${asset.path}`)
        }
        const record = resourceStore.getResource(asset.path)
        if (!record || !isTextMimeType(record.content.mimeType))
          throw new Error(`Application resource not found: ${asset.path}`)
        const url = runtimeModuleLoader.createResourceUrl(asset.path)

        if (asset.kind === 'stylesheet') {
          const link = document.createElement('link')
          link.rel = 'stylesheet'
          link.href = url
          document.head.appendChild(link)
          nodes.push(link)
          styles.set(asset.path, link)
          continue
        }

        nodes.push(await loadClassicScript(url, record.content.data, asset.path))
      }
    }
  } catch (error) {
    for (const node of nodes) node.remove()
    throw error
  }
  return {
    dispose() {
      for (const node of nodes) node.remove()
    },
    refreshStyles(ids) {
      for (const id of ids) {
        const link = styles.get(id)
        if (!link) continue
        if (resourceStore.getResource(id)) {
          link.href = runtimeModuleLoader.createResourceUrl(id)
          if (!link.isConnected) document.head.append(link)
        } else link.remove()
      }
    }
  }
}

async function loadClassicScript(url: string, source: string, id: string): Promise<HTMLScriptElement> {
  return await new Promise<HTMLScriptElement>((resolve, reject) => {
    const script = document.createElement('script')
    // file: 协议下外链 blob: 脚本可能被浏览器拦截，改为内联源码执行。
    if (location.protocol === 'file:') {
      if (!source) {
        reject(new Error(`Unable to read application resource source: ${id}`))
        return
      }
      script.textContent = source
      document.head.appendChild(script)
      resolve(script)
      return
    }
    script.src = url
    script.addEventListener('load', () => resolve(script), { once: true })
    script.addEventListener(
      'error',
      () => {
        script.remove()
        reject(new Error(`Unable to load application resource: ${id}`))
      },
      {
        once: true,
      }
    )
    document.head.appendChild(script)
  })
}
