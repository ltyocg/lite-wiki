// @vitest-environment jsdom

import { createRecordCatalog, getRuntimeApi, getSharedSingletons, RuntimeModuleLoader } from '@lite-wiki/runtime'
import { getRuntimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { afterAll, expect, test, vi } from 'vitest'
import './platform/compiler.ts'
import {
  defineApplicationUI,
  type IApplicationUI,
  type PluginContext,
  type PluginGateContext
} from './application/contracts.ts'
import { applicationStateKey } from './application/update.ts'
import type { PluginResourceBundle } from './kernel/resources.ts'
import startApplication from './main.ts'

const uiEntry = '$:/plugins/test-ui/ui.js'
const gateEntry = '$:/plugins/test-ui/gate.js'
const htmlEntry = '$:/plugins/test-ui/html.js'
const activateEntry = '$:/plugins/test-ui/index.js'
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
    gate: gateEntry,
    html: htmlEntry,
    entry: activateEntry
  },
  entries: [uiEntry, gateEntry, htmlEntry, activateEntry].map((id) => ({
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
    if (id === gateEntry) return { default: () => {} }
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
    await state.current!.unmount()
    resume.resolve()

    await expect(starting).rejects.toMatchObject({ name: 'AbortError' })
    expect(mount).toHaveBeenCalledTimes(phase === '加载 UI 入口' ? 0 : 1)
    expect(onReady).not.toHaveBeenCalled()
  } finally {
    resume.resolve()
    await starting.catch(() => {})
    state.hotUpdateController?.abort()
    await state.current?.unmount()
    shared.delete(applicationStateKey, state)
    importUi.mockRestore()
    document.body.replaceChildren()
    document.documentElement.removeAttribute('lang')
  }
})

test.each(['成功', '门禁失败', '挂载失败'])('启动顺序及回滚：%s', async (outcome) => {
  const events: string[] = []
  const failure = new Error(outcome)
  const imports = vi.spyOn(loader, 'import').mockImplementation(async (id) => {
    switch (id) {
      case gateEntry:
        return {
          default: ({ application }: PluginGateContext) => {
            events.push('gate')
            expect(application.document).toBe(document)
            expect(application.localization.language).toBeTruthy()
            expect(application.moduleLoader.createScope).toBeTypeOf('function')
            expect(application.resourceStore.getResource(gateEntry)?.id).toBe(gateEntry)
            expect(application.resourceStore.getBundle(uiBundle.id)?.entries).toHaveLength(uiBundle.entries.length)
            expect(application).not.toHaveProperty('onReady')
            expect(application).not.toHaveProperty('saveHtml')
            for (const key of [
              'applyChanges',
              'writeResource',
              'deleteResource',
              'writeBundle',
              'deleteBundle',
              'exportItems'
            ])
              expect(application.resourceStore).not.toHaveProperty(key)
            if (outcome === '门禁失败') throw failure
            return 'unlocked'
          }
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
        events.push('load-plugin')
        return {
          default: {
            activate({ application, gateResult, signal, onDispose }: PluginContext) {
              expect(gateResult).toBe('unlocked')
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
            mount({ signal }) {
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
        'gate',
        'load-html',
        'flush',
        'load-plugin',
        'activate',
        'load-ui',
        'mount',
        'flush',
        'ready'
      ])
    } else {
      await expect(starting).rejects.toBe(failure)
      expect(events).toEqual(
        outcome === '门禁失败'
          ? ['gate']
          : ['gate', 'load-html', 'flush', 'load-plugin', 'activate', 'load-ui', 'mount', 'unmount', 'flush', 'dispose']
      )
    }
  } finally {
    state.hotUpdateController?.abort()
    await state.current?.unmount()
    shared.delete(applicationStateKey, state)
    imports.mockRestore()
    document.body.replaceChildren()
    document.documentElement.removeAttribute('lang')
  }
})
