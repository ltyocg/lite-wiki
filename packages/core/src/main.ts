import { getSharedSingletons, type RuntimeModuleLoader } from '@lite-wiki/runtime'
import type {
  ApplicationHost,
  IApplicationUI,
  PluginGate,
  PluginGateHost,
  PluginModule
} from './application/contracts.ts'
import { createApplicationModuleLoader } from './application/module-loader.ts'
import { ApplicationPluginHost, createPluginGateHost } from './application/plugin-host.ts'
import { type ApplicationUIChoice, planApplicationUIChoices } from './application/plugins.ts'
import { prepareApplicationRuntimeContext, refreshApplicationRuntimeContext } from './application/runtime.ts'
import { chooseApplicationUI, showUIChoiceSaveNotice } from './application/ui-choice.ts'
import {
  type ApplicationRuntime,
  type ApplicationState,
  applicationStateKey,
  handleApplicationUpdate
} from './application/update.ts'
import { planPluginActivation, type PluginManifest } from './kernel/plugin-manifest.ts'
import { isPluginResourceBundle } from './kernel/resources.ts'
import { listStoreBundlesRaw } from './kernel/store-internal.ts'
import type { Localization } from './localization.ts'
import {
  assertPluginHtmlDefinition,
  type PluginHtmlDefinition,
  type PluginHtmlRenderer
} from './platform/html-definition.ts'
import { pruneHtmlRuntimeNodes, saveApplicationHtml, startHtmlResourceStorePersistence } from './platform/html.ts'
import { initializeLocalization } from './platform/i18n/localization.ts'
import { createPluginPackageManager } from './platform/plugin-packages.ts'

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
  let localization: Localization
  let selectedUI: ApplicationUIChoice
  let gateResults: Map<string, unknown>
  const mountController = new AbortController()
  const moduleLoader = createApplicationModuleLoader(runtimeModuleLoader)
  try {
    const choices = planApplicationUIChoices(plugins)
    localization = initializeLocalization({
      resourceStore,
      document,
      language: navigator.language,
      signal: mountController.signal
    })
    // 启动门禁先于主界面选择：需要口令等前置条件的应用不应先显示其他界面。
    const gateHost = createPluginGateHost({ document, resourceStore, moduleLoader, localization })
    gateResults = await runStartupGates(plugins, gateHost, runtimeModuleLoader, hotUpdateController.signal)
    hotUpdateController.signal.throwIfAborted()
    if (choices.length === 1) {
      selectedUI = choices[0]
    } else {
      selectedUI = await chooseApplicationUI(document, choices, localization, hotUpdateController.signal)
      const disabled = new Set(
        choices.filter(({ pluginId }) => pluginId !== selectedUI.pluginId).map(({ pluginId }) => pluginId)
      )
      createPluginPackageManager(resourceStore).setEnabled([...disabled], false)
      plugins = plugins.filter(({ id }) => !disabled.has(id))
      state.unsavedUIChoice = true
    }
  } catch (error) {
    mountController.abort()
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
    hotUpdateController.signal.throwIfAborted()
  } catch (error) {
    mountController.abort()
    throw error
  }
  const readyListeners = new Map<() => void, () => void>()
  const clearReadyListeners = () => {
    for (const remove of readyListeners.values()) remove()
  }
  let ready = false
  let removeSaveChoiceNotice: (() => void) | undefined
  const applicationHost: ApplicationHost = {
    document,
    resourceStore,
    moduleLoader,
    localization,
    onReady(listener, { signal } = {}) {
      signal?.throwIfAborted()
      if (mountController.signal.aborted) return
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
    async saveHtml(options) {
      mountController.signal.throwIfAborted()
      await saveApplicationHtml({
        resourceStore,
        plugins: htmlPlugins,
        title: options?.title,
        transformItems: async (items) => {
          const transformed = await pluginsHost.transformSavedHtml(items)
          mountController.signal.throwIfAborted()
          return transformed
        }
      })
      state.unsavedUIChoice = false
      removeSaveChoiceNotice?.()
      removeSaveChoiceNotice = undefined
    }
  }
  const pluginsHost = new ApplicationPluginHost(applicationHost)
  const host = pluginsHost.lifecycle
  let htmlPersistence: ReturnType<typeof startHtmlResourceStorePersistence> | undefined
  let unmounting: Promise<void> | undefined
  let stopping: Promise<void> | undefined
  const runtime: NonNullable<ApplicationState['current']> = {
    host: pluginsHost,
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
        clearReadyListeners()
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
      pluginsHost.register(
        manifest,
        entry
          ? async () => (await runtimeModuleLoader.import(entry, { reload: 'host' })).default as PluginModule
          : undefined,
        gateResults.get(manifest.id)
      )
    }
    await host.start()
    mountController.signal.throwIfAborted()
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
      host: pluginsHost.access,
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
      const saveChoiceHtml = () => {
        // 保存提示没有独立的错误出口；失败时保留提示，并记录到宿主诊断和控制台。
        applicationHost.saveHtml().catch((error: unknown) => {
          console.error('LiteWiki save HTML failed:', error)
          host.diagnostics.report({
            code: 'save-html-failed',
            message: String(error),
            severity: 'error',
            source: '@lite-wiki/core',
            details: error
          })
        })
      }
      removeSaveChoiceNotice = showUIChoiceSaveNotice(document, saveChoiceHtml, localization, mountController.signal)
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

/** 按激活顺序执行启用插件的启动门禁；任一门禁失败或被取消时，应用不继续启动。 */
async function runStartupGates(
  manifests: readonly PluginManifest[],
  application: PluginGateHost,
  loader: RuntimeModuleLoader,
  signal: AbortSignal
): Promise<Map<string, unknown>> {
  const results = new Map<string, unknown>()
  for (const manifest of planPluginActivation(manifests)) {
    if (!manifest.gate) continue
    signal.throwIfAborted()
    const module = (await loader.import(manifest.gate, { reload: 'host' })).default as unknown
    if (typeof module !== 'function')
      throw new Error(
        `Invalid Plugin gate: ${manifest.id}. Expected a default export with a function: ${manifest.gate}`
      )
    signal.throwIfAborted()
    results.set(manifest.id, await (module as PluginGate)({ pluginId: manifest.id, signal, application }))
  }
  return results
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
