import {
  defineSharedObjectKey,
  getOrCreateGlobalSharedObjectRegistry,
  isTextMimeType,
  type RuntimeModuleLoader,
  type RuntimeModuleUpdateEvent,
  systemMainPath,
} from '@lite-wiki/runtime'
import { applicationReadyEventName, type ApplicationShellContribution } from './application.ts'
import { HtmlResourceStorePersistence, pruneHtmlRuntimeNodes } from './html.ts'
import { disposeLocalization, initializeLocalization } from './i18n.ts'
import { assertPluginId, type Plugin, PluginHost } from './plugins.ts'
import { createPluginResourcePath, isPluginResourceBundle, type StoreReader } from './resources.ts'
import { applicationRuntimeContext, refreshApplicationRuntimeContext } from './runtime.ts'

/** 应用启动后可供 Shell 和宿主使用的运行时实例。 */
export type ApplicationRuntime = {
  host: PluginHost
  plugins: readonly Plugin[]
  dispose(): Promise<void>
  refreshStyles(ids: readonly string[]): void
}

type ApplicationState = {
  current?: ApplicationRuntime & { unmount(preserveState?: boolean): Promise<void> }
  controller?: AbortController
  restarting: boolean
  shellStates: Map<string, Record<string, unknown>>
  shellDisposers: Map<string, () => void>
  errorNode?: HTMLElement
}

const applicationStateKey = defineSharedObjectKey<ApplicationState>('lite-wiki.application-lifecycle')

type PluginModule = {
  default?: Plugin
}

/** 读取应用插件、加载静态资源、启动插件宿主并挂载 Shell。 */
export default async function startApplication(): Promise<ApplicationRuntime> {
  refreshApplicationRuntimeContext()
  const { resourceStore, runtimeModuleLoader } = applicationRuntimeContext
  const sharedObjects = getOrCreateGlobalSharedObjectRegistry()
  const state: ApplicationState = sharedObjects.get(applicationStateKey) ?? {
    restarting: false,
    shellStates: new Map(),
    shellDisposers: new Map(),
  }
  sharedObjects.set(applicationStateKey, state)
  state.controller?.abort()
  state.controller = new AbortController()
  runtimeModuleLoader.subscribe((event) => handleApplicationUpdate(state, runtimeModuleLoader, event), {
    signal: state.controller.signal,
  })
  state.errorNode?.remove()
  // i18n 必须先于插件注册就绪：插件的 register 阶段就可能读取翻译。
  let plugins: readonly Plugin[]
  try {
    initializeLocalization()
    plugins = await loadApplicationPlugins(resourceStore, runtimeModuleLoader)
  } catch (error) {
    disposeLocalization()
    throw error
  }
  const htmlPersistence = new HtmlResourceStorePersistence(resourceStore, plugins, document)
  // 持久化要在任何写入方启动前就位，之后的 document 层变化才会被同步进 HTML。
  const host = new PluginHost()
  const Controller = document.defaultView?.AbortController ?? AbortController
  const shellController = new Controller()
  let assets: Awaited<ReturnType<typeof loadApplicationAssets>> | undefined
  let disposed = false
  let shellCleanup: (() => void) | undefined
  const lifecycle: import('./application.ts').ApplicationShellContext['lifecycle'] = {
    reason: 'dispose',
    onDispose(cleanup) {
      shellCleanup = cleanup
    },
  }
  const runtime: ApplicationRuntime & { unmount(preserveState?: boolean): Promise<void> } = {
    host,
    plugins,
    refreshStyles(ids) {
      assets?.refreshStyles(ids)
    },
    async dispose() {
      await runtime.unmount()
      if (state.current === runtime || state.current === undefined) {
        for (const cleanup of state.shellDisposers.values()) cleanup()
        state.shellDisposers.clear()
        state.controller?.abort()
        applicationRuntimeContext.hotUpdates.dispose()
        state.current = undefined
        await applicationRuntimeContext.runtimeModuleLoader.dispose()
      }
    },
    async unmount(preserveState = false) {
      if (disposed) return
      disposed = true
      lifecycle.reason = preserveState ? 'update' : 'dispose'
      shellController.abort()
      if (!preserveState) shellCleanup?.()
      let cleanupError: unknown
      try {
        htmlPersistence.flush()
      } catch (error) {
        cleanupError = error
      }
      htmlPersistence.stop()
      try {
        await host.stop()
      } catch (error) {
        cleanupError ??= error
      } finally {
        assets?.dispose()
        disposeLocalization()
      }
      if (cleanupError) throw cleanupError
    },
  }
  // 即使启动途中失败，下一次资源修复也能先清理这一轮的所有资源。
  state.current = runtime
  try {
    htmlPersistence.start()
    assets = await loadApplicationAssets(plugins, resourceStore, runtimeModuleLoader)
    for (const plugin of plugins) host.register(plugin)
    await host.start()
    const shellPlugin = resolveShellPlugin(plugins)
    for (const [id, cleanup] of state.shellDisposers) {
      if (id !== shellPlugin.id) {
        cleanup()
        state.shellDisposers.delete(id)
      }
    }
    const shellEntry = resolvePluginModulePath(resourceStore, shellPlugin.id, 'layout')
    pruneHtmlRuntimeNodes(document)
    const shellModule = (await runtimeModuleLoader.import(shellEntry)) as {
      default?: ApplicationShellContribution['mount']
    }
    if (typeof shellModule.default !== 'function') {
      throw new Error(`Application Shell must provide a default export: ${shellEntry}`)
    }
    const shellState = state.shellStates.get(shellPlugin.id) ?? {}
    state.shellStates.set(shellPlugin.id, shellState)
    await shellModule.default({ host, signal: shellController.signal, state: shellState, lifecycle })
    if (shellCleanup) state.shellDisposers.set(shellPlugin.id, shellCleanup)
    htmlPersistence.flush()
    state.restarting = false
    host.events.dispatchEvent(new Event(applicationReadyEventName))
    return runtime
  } catch (error) {
    await runtime.unmount()
    state.current = undefined
    throw error
  }
}

async function handleApplicationUpdate(
  state: ApplicationState,
  loader: RuntimeModuleLoader,
  event: RuntimeModuleUpdateEvent,
): Promise<void> {
  if (event.phase === 'before') {
    const scriptChanged = state.current?.plugins.some((plugin) =>
      plugin.assets?.some((asset) => asset.kind === 'classic-script' && event.changed.includes(asset.path)),
    )
    state.restarting = state.restarting || event.unaccepted.length > 0 || scriptChanged === true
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
    state.current?.refreshStyles(event.changed)
    state.errorNode?.remove()
  }
}

async function loadApplicationPlugins(
  resourceStore: StoreReader,
  runtimeModuleLoader: RuntimeModuleLoader
): Promise<readonly Plugin[]> {
  const plugins: Plugin[] = []
  for (const entry of discoverPluginEntries(resourceStore)) {
    const pluginModule = (await runtimeModuleLoader.import(entry.path)) as PluginModule
    const plugin = pluginModule.default
    if (!plugin) throw new Error(`Plugin entry has no default plugin export: ${entry.path}`)
    if (plugin.id !== entry.pluginId) {
      throw new Error(`Plugin entry identity mismatch: resource is ${entry.pluginId}, export is ${plugin.id}`)
    }
    plugins.push(plugin)
  }
  return plugins
}

function discoverPluginEntries(resourceStore: StoreReader): readonly { path: string; pluginId: string }[] {
  const entries: { path: string; pluginId: string }[] = []
  for (const bundle of resourceStore.listBundles()) {
    if (!isPluginResourceBundle(bundle)) continue
    const pluginId = bundle.title
    assertPluginId(pluginId)
    const entryPaths = bundle.entries
      .map((entry) => entry.id)
      .filter(
        (id) =>
          id === `$:/plugins/${pluginId}/index.js` ||
          id === `$:/plugins/${pluginId}/index.ts` ||
          id === `$:/plugins/${pluginId}/index.tsx`
      )
    if (entryPaths.length !== 1) {
      throw new Error(`Plugin bundle must contain exactly one index.js, index.ts or index.tsx entry: ${bundle.id}`)
    }
    const entryPath = entryPaths[0]
    if (!resourceStore.getResource(entryPath)) throw new Error(`Plugin bundle entry not found: ${entryPath}`)
    entries.push({ path: entryPath, pluginId })
  }
  // 按插件 ID 排序让入口发现顺序确定，无依赖关系时插件加载顺序稳定可复现。
  return entries.toSorted((left, right) => left.pluginId.localeCompare(right.pluginId))
}

function resolvePluginModulePath(resourceStore: StoreReader, pluginId: string, moduleName: string): string {
  const bundleId = `$:/plugins/${pluginId}`
  const extensions = ['.tsx', '.ts', '.js', '.jsx', '.mjs']
  for (const extension of extensions) {
    const resourcePath = createPluginResourcePath(pluginId, `${moduleName}${extension}`)
    if (resourceStore.getResource(resourcePath)) return resourcePath
  }
  throw new Error(`Application Shell module not found: ${bundleId}/${moduleName}`)
}

async function loadApplicationAssets(
  plugins: readonly Plugin[],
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

function resolveShellPlugin(plugins: readonly Plugin[]): Plugin {
  const shellPlugins = plugins.filter((plugin) => plugin.shell === true)
  if (shellPlugins.length !== 1) {
    throw new Error(`The application must have exactly one Shell, found ${shellPlugins.length}.`)
  }
  return shellPlugins[0]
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
      },
    )
    document.head.appendChild(script)
  })
}
