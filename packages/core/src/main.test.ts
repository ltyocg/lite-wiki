// @vitest-environment jsdom

import { createRecordCatalog, getRuntimeApi, getSharedSingletons, RuntimeModuleLoader } from '@lite-wiki/runtime'
import { getRuntimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { afterAll, expect, test, vi } from 'vitest'
import './platform/compiler.ts'
import {
  defineApplicationUI,
  definePluginPreparation,
  type IApplicationUI,
  type PluginActivationContext,
  type PluginPreparationContext
} from './application/contracts.ts'
import { applicationStateKey } from './application/update.ts'
import type { PluginResourceBundle } from './kernel/resources.ts'
import startApplication from './main.ts'

const uiEntry = '$:/plugins/test-ui/ui.js'
const prepareEntry = '$:/plugins/test-ui/prepare.js'
const htmlEntry = '$:/plugins/test-ui/html.js'
const activateEntry = '$:/plugins/test-ui/activate.js'
const uiBundle: PluginResourceBundle = {
  id: '$:/plugins/test-ui',
  bundleType: 'plugin',
  title: 'test-ui',
  enabled: true,
  manifest: {
    id: 'test-ui',
    version: '1.0.0',
    pluginDependencies: [],
    ui: uiEntry,
    prepare: prepareEntry,
    html: htmlEntry,
    activate: activateEntry
  },
  entries: [uiEntry, prepareEntry, htmlEntry, activateEntry].map((id) => ({
    id,
    content: { mimeType: 'application/javascript', data: '' },
    fields: {}
  }))
}
const loader = new RuntimeModuleLoader(createRecordCatalog(uiBundle.entries), {
  runtimeCompiler: getRuntimeApi().readRuntimeCompiler()
})
getRuntimeInitializationApi().set([uiBundle], loader.catalog, loader)
afterAll(() => loader.close())

test.each(['加载 UI 入口', '等待异步 mount'] as const)('%s期间取消不会完成应用启动', async (phase) => {
  const suspended = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const pause = () => {
    suspended.resolve()
    return resume.promise
  }
  const onReady = vi.fn()
  const mount = vi.fn<IApplicationUI['mount']>(async ({ application }) => {
    if (phase === '等待异步 mount') await pause()
    application.onReady(onReady)
  })
  const importUi = vi.spyOn(loader, 'import').mockImplementation(async (id) => {
    if (id === prepareEntry) return { default: { prepare() {} } }
    if (id === htmlEntry) return { default: () => [] }
    if (id === activateEntry) return { default: {} }
    if (phase === '加载 UI 入口') await pause()
    return { default: defineApplicationUI({ mount }) }
  })
  const starting = startApplication()
  const shared = getSharedSingletons()
  const state = shared.require(applicationStateKey)
  try {
    await Promise.race([suspended.promise, starting])
    await state.current!.stopRound()
    resume.resolve()

    await expect(starting).rejects.toMatchObject({ name: 'AbortError' })
    expect(mount).toHaveBeenCalledTimes(phase === '加载 UI 入口' ? 0 : 1)
    expect(onReady).not.toHaveBeenCalled()
  } finally {
    resume.resolve()
    await starting.catch(() => {})
    state.hotUpdateController?.abort()
    await state.current?.stopRound()
    shared.delete(applicationStateKey, state)
    importUi.mockRestore()
    document.body.replaceChildren()
    document.documentElement.removeAttribute('lang')
  }
})

test('就绪通知隔离同步异常和异步拒绝，保持立即调用、取消和非阻塞语义', async () => {
  const syncError = new Error('sync ready listener failed')
  const asyncError = new Error('async ready listener failed')
  const lateError = new Error('ready listener registered after startup failed')
  const result = Promise.withResolvers<void>()
  const ready = vi.fn()
  const cancelled = vi.fn()
  const cancelReady = new AbortController()
  const canceledTask = new AbortController()
  const abortResult = Promise.withResolvers<void>()
  let application: PluginActivationContext['application'] | undefined
  const imports = vi.spyOn(loader, 'import').mockImplementation(async (id) => {
    if (id === prepareEntry) return { default: { prepare() {} } }
    if (id === htmlEntry) return { default: () => [] }
    if (id === uiEntry) return { default: defineApplicationUI({ mount() {} }) }
    return {
      default: {
        activate(context: PluginActivationContext) {
          application = context.application
          application.onReady(() => {
            throw syncError
          })
          application.onReady(() => result.promise)
          application.onReady(() => abortResult.promise, { signal: canceledTask.signal })
          application.onReady(cancelled, { signal: cancelReady.signal })
          cancelReady.abort()
          application.onReady(ready)
        }
      }
    }
  })
  const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
  const starting = startApplication()
  const shared = getSharedSingletons()
  const state = shared.require(applicationStateKey)
  try {
    const runtime = await starting
    const { lifecycle } = runtime.host
    expect(lifecycle.state).toBe('active')
    expect(ready).toHaveBeenCalledTimes(1)
    expect(cancelled).not.toHaveBeenCalled()
    const immediate = vi.fn(() => {
      throw lateError
    })
    expect(() => application!.onReady(immediate)).not.toThrow()
    expect(immediate).toHaveBeenCalledTimes(1)
    expect(() => application!.onReady(cancelled, { signal: cancelReady.signal })).toThrow(cancelReady.signal.reason)
    result.reject(asyncError)
    canceledTask.abort()
    abortResult.reject(canceledTask.signal.reason)
    await vi.waitFor(() =>
      expect(lifecycle.diagnostics.list().map(({ code, details }) => [code, details])).toEqual(
        [syncError, lateError, asyncError].map((error) => ['application-ready-listener-failed', error])
      )
    )
    expect(logError).toHaveBeenCalledTimes(3)
    expect(lifecycle.state).toBe('active')
    await state.current!.stopRound()
    application!.onReady(cancelled)
    expect(cancelled).not.toHaveBeenCalled()
  } finally {
    result.resolve()
    abortResult.resolve()
    await starting.catch(() => {})
    state.hotUpdateController?.abort()
    await state.current?.stopRound()
    shared.delete(applicationStateKey, state)
    imports.mockRestore()
    logError.mockRestore()
    document.body.replaceChildren()
    document.documentElement.removeAttribute('lang')
  }
})

test.each(['成功', '准备失败', '准备入口无效', '挂载失败'])('启动顺序及回滚：%s', async (outcome) => {
  const events: string[] = []
  const failure = new Error(outcome)
  const imports = vi.spyOn(loader, 'import').mockImplementation(async (id) => {
    switch (id) {
      case prepareEntry:
        if (outcome === '准备入口无效') return { default: () => 'unlocked' }
        return {
          default: definePluginPreparation({
            async prepare(context: PluginPreparationContext) {
              const { application, pluginId, signal } = context
              expect(pluginId).toBe(uiBundle.manifest.id)
              expect(signal.aborted).toBe(false)
              expect(application.document).toBe(document)
              expect(application.localization.language).toBeTruthy()
              expect(application.moduleLoader.createScope).toBeTypeOf('function')
              expect(application.resourceStore.getResource(prepareEntry)?.id).toBe(prepareEntry)
              expect(application.resourceStore.getBundle(uiBundle.id)?.entries).toHaveLength(uiBundle.entries.length)
              for (const key of ['listEnabledPlugins', 'onReady', 'saveHtml'])
                expect(application).not.toHaveProperty(key)
              for (const key of [
                'applyChanges',
                'writeResource',
                'deleteResource',
                'writeBundle',
                'deleteBundle',
                'exportItems'
              ])
                expect(application.resourceStore).not.toHaveProperty(key)
              await Promise.resolve()
              events.push('prepare')
              if (outcome === '准备失败') throw failure
              return 'unlocked'
            }
          })
        }
      case htmlEntry:
        events.push('load-html')
        return {
          default: () => {
            events.push('flush')
            return []
          }
        }
      case activateEntry:
        events.push('load-activation')
        return {
          default: {
            activate(context: PluginActivationContext) {
              const { application, prepareResult, signal, onDispose } = context
              expect(prepareResult).toBe('unlocked')
              expect(context).not.toHaveProperty('host')
              const enabled = application.listEnabledPlugins()
              expect(enabled).toEqual([uiBundle.manifest])
              expect(enabled[0]).not.toBe(application.listEnabledPlugins()[0])
              expect(application.resourceStore.applyChanges).toBeTypeOf('function')
              expect(application.saveHtml).toBeTypeOf('function')
              application.onReady(() => events.push('ready'))
              events.push('activate')
              onDispose(() => {
                expect(signal.aborted).toBe(true)
                events.push('dispose')
              })
            }
          }
        }
      case uiEntry:
        events.push('load-ui')
        return {
          default: defineApplicationUI({
            mount(context) {
              const { application, signal, sessionSignal } = context
              expect(context).not.toHaveProperty('host')
              expect(application.listEnabledPlugins()).toEqual([uiBundle.manifest])
              expect(sessionSignal).not.toBe(signal)
              events.push('mount')
              signal.addEventListener('abort', () => events.push('unmount'), { once: true })
              if (outcome === '挂载失败') throw failure
            }
          })
        }
      default:
        throw new Error(`Unexpected import: ${id}`)
    }
  })
  const starting = startApplication()
  const shared = getSharedSingletons()
  const state = shared.require(applicationStateKey)
  try {
    if (outcome === '成功') {
      await starting
      expect(events).toEqual([
        'prepare',
        'load-html',
        'flush',
        'load-activation',
        'activate',
        'load-ui',
        'mount',
        'flush',
        'ready'
      ])
    } else if (outcome === '准备入口无效') {
      await expect(starting).rejects.toThrow('Invalid plugin preparation for test-ui')
      expect(events).toEqual([])
    } else {
      await expect(starting).rejects.toBe(failure)
      expect(events).toEqual(
        outcome === '准备失败'
          ? ['prepare']
          : [
              'prepare',
              'load-html',
              'flush',
              'load-activation',
              'activate',
              'load-ui',
              'mount',
              'unmount',
              'flush',
              'dispose'
            ]
      )
    }
  } finally {
    state.hotUpdateController?.abort()
    await state.current?.stopRound()
    shared.delete(applicationStateKey, state)
    imports.mockRestore()
    document.body.replaceChildren()
    document.documentElement.removeAttribute('lang')
  }
})
