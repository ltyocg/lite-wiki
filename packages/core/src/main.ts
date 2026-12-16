import { getSharedSingletons, runtimeApi, type RuntimeModuleLoader } from '@lite-wiki/runtime'
import type { ApplicationHost, IApplicationUI } from './application/contracts.ts'
import { prepareApplicationRuntimeContext, refreshApplicationRuntimeContext } from './application/runtime.ts'
import { chooseApplicationUI, showUIChoiceSaveNotice } from './application/ui-choice.ts'
import { type ApplicationState, applicationStateKey, handleApplicationUpdate } from './application/update.ts'
import { pruneHtmlRuntimeNodes, saveApplicationHtml, startHtmlResourceStorePersistence } from './platform/html.ts'
import { initializeLocalization, localization } from './platform/i18n/localization.ts'
import { PluginHost } from './plugins/host.ts'
import {
  type ApplicationUIChoice,
  assertPluginHtmlDefinition,
  planApplicationUIChoices,
  type PluginHtmlDefinition,
  type PluginHtmlRenderer,
  type PluginManifest,
  type PluginModule
} from './plugins/manifest.ts'
import { isPluginResourceBundle } from './resources.ts'
import { listStoreBundlesRaw } from './store-internal.ts'

export type ApplicationRuntime = {
  host: PluginHost
  plugins: readonly PluginManifest[]
  stop(): Promise<void>
}

export default function startApplication(): Promise<ApplicationRuntime> {
  const sharedSingletons = getSharedSingletons()
  const state: ApplicationState = sharedSingletons.get(applicationStateKey) ?? { restarting: false }
  sharedSingletons.set(applicationStateKey, state)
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
  state.hotUpdateController?.abort()
  const hotUpdateController = (state.hotUpdateController = new AbortController())
  const { resourceStore, runtimeModuleLoader } = prepareApplicationRuntimeContext()
  state.errorNode?.remove()
  state.errorNode = undefined
  let plugins = listStoreBundlesRaw(resourceStore)
    .flatMap((bundle) => (isPluginResourceBundle(bundle) && bundle.enabled ? [bundle.manifest] : []))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const localizationController = new AbortController()
  let selectedUI: ApplicationUIChoice
  try {
    const choices = planApplicationUIChoices(plugins)
    initializeLocalization(localizationController.signal)
    if (choices.length === 1) {
      selectedUI = choices[0]
    } else {
      selectedUI = await chooseApplicationUI(document, choices, hotUpdateController.signal)
      const disabled = new Set(
        choices.filter(({ pluginId }) => pluginId !== selectedUI.pluginId).map(({ pluginId }) => pluginId)
      )
      resourceStore.setPluginsEnabled([...disabled], false)
      plugins = plugins.filter(({ id }) => !disabled.has(id))
      state.unsavedUIChoice = true
    }
  } catch (error) {
    localizationController.abort()
    throw error
  } finally {
    // 选择只改变应用的启用标记，模块目录不变。在选定组合后连接，避免启动时触发一次递归热重启。
    // 规划失败也要连接，以便后续资源变更修复应用。
    if (!hotUpdateController.signal.aborted) {
      refreshApplicationRuntimeContext(hotUpdateController.signal)
      runtimeModuleLoader.subscribe((event) => handleApplicationUpdate(state, runtimeModuleLoader, event), {
        signal: hotUpdateController.signal
      })
    }
  }
  const { pluginId: uiId, entry: uiEntry } = selectedUI
  let htmlPlugins: readonly PluginHtmlDefinition[]
  try {
    htmlPlugins = await loadPluginHtml(plugins, runtimeModuleLoader)
  } catch (error) {
    localizationController.abort()
    throw error
  }
  const readyListeners = new Map<() => void, () => void>()
  let ready = false
  let removeSaveChoiceNotice: (() => void) | undefined
  const applicationHost: ApplicationHost = {
    document,
    resourceStore,
    moduleLoader: runtimeModuleLoader,
    compiler: runtimeApi.readRuntimeCompiler(),
    localization,
    onReady(listener, { signal } = {}) {
      signal?.throwIfAborted()
      if (ready) {
        listener()
        return
      }
      if (readyListeners.has(listener)) return
      const remove = () => {
        readyListeners.delete(listener)
        signal?.removeEventListener('abort', remove)
      }
      readyListeners.set(listener, remove)
      signal?.addEventListener('abort', remove, { once: true })
    },
    saveHtml(options) {
      saveApplicationHtml({ resourceStore, plugins: htmlPlugins, title: options?.title })
      state.unsavedUIChoice = false
      removeSaveChoiceNotice?.()
      removeSaveChoiceNotice = undefined
    }
  }
  const host = new PluginHost({ application: applicationHost })
  const mountController = new AbortController()
  let htmlPersistence: ReturnType<typeof startHtmlResourceStorePersistence> | undefined
  let unmounting: Promise<void> | undefined
  let stopping: Promise<void> | undefined
  const runtime: NonNullable<ApplicationState['current']> = {
    host,
    plugins,
    stop() {
      return (stopping ??= Promise.resolve().then(async () => {
        // 应用不会在等待插件清理时再响应新的资源变更。
        if (state.current === runtime || state.current === undefined) state.hotUpdateController?.abort()
        const errors: unknown[] = []
        try {
          await runtime.unmount()
        } catch (error) {
          errors.push(error)
        }
        if (state.current === runtime || state.current === undefined) {
          endUISession(state)
          state.current = undefined
          try {
            await runtimeModuleLoader.close()
          } catch (error) {
            errors.push(error)
          }
        }
        if (errors.length) throw new AggregateError(errors, 'Application stop failed.')
      }))
    },
    unmount(preserveState = false) {
      return (unmounting ??= Promise.resolve().then(async () => {
        ready = false
        for (const remove of readyListeners.values()) remove()
        mountController.abort()
        if (!preserveState) endUISession(state)
        const errors: unknown[] = []
        try {
          htmlPersistence?.flush()
        } catch (error) {
          errors.push(error)
        }
        try {
          await host.stop()
        } catch (error) {
          errors.push(error)
        }
        localizationController.abort()
        if (errors.length) throw new AggregateError(errors, 'Application unmount failed.')
      }))
    }
  }
  state.current = runtime
  let createdUISession = false
  try {
    htmlPersistence = startHtmlResourceStorePersistence(resourceStore, htmlPlugins, document, mountController.signal)
    for (const manifest of plugins) {
      const { entry } = manifest
      host.register(
        manifest,
        entry
          ? async () => (await runtimeModuleLoader.import(entry, { reload: 'host' })).default as PluginModule
          : undefined
      )
    }
    await host.start()
    const ui = (await runtimeModuleLoader.import(uiEntry, { reload: 'host' })).default as IApplicationUI | undefined
    mountController.signal.throwIfAborted()
    if (typeof ui?.mount !== 'function') {
      throw new Error(`Invalid Application UI: ${uiId}. Expected a default export with mount(context): ${uiEntry}`)
    }
    let session = state.uiSession
    if (session?.pluginId !== uiId) {
      endUISession(state)
      session = { pluginId: uiId, state: {}, controller: new AbortController() }
      state.uiSession = session
      createdUISession = true
    }
    pruneHtmlRuntimeNodes(document)
    await ui.mount({
      application: applicationHost,
      host: host.access,
      signal: mountController.signal,
      lifetimeSignal: session.controller.signal,
      state: session.state
    })
    mountController.signal.throwIfAborted()
    htmlPersistence.flush()
    state.restarting = false
    ready = true
    for (const [listener, remove] of readyListeners) {
      remove()
      listener()
    }
    if (state.unsavedUIChoice) {
      removeSaveChoiceNotice = showUIChoiceSaveNotice(
        document,
        () => applicationHost.saveHtml(),
        mountController.signal
      )
    }
    return runtime
  } catch (error) {
    let cleanupError: unknown
    try {
      // 已存在的主界面会话保留给热更新重试；新建会话的启动失败需要回滚。
      await runtime.unmount(!createdUISession)
    } catch (failure) {
      cleanupError = failure
    }
    state.current = undefined
    if (cleanupError) throw new AggregateError([error, cleanupError], String(error), { cause: error })
    throw error
  }
}

function endUISession(state: ApplicationState): void {
  const session = state.uiSession
  state.uiSession = undefined
  session?.controller.abort()
}

async function loadPluginHtml(
  manifests: readonly PluginManifest[],
  loader: RuntimeModuleLoader
): Promise<readonly PluginHtmlDefinition[]> {
  const definitions: PluginHtmlDefinition[] = []
  for (const manifest of manifests) {
    if (!manifest.html) continue
    const module = (await loader.import(manifest.html)) as { default: PluginHtmlRenderer }
    const definition = { id: manifest.id, html: module.default }
    assertPluginHtmlDefinition(definition)
    definitions.push(definition)
  }
  return definitions
}
