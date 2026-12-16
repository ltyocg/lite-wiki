// @vitest-environment jsdom

import { createRecordCatalog, getSharedSingletons, runtimeApi, RuntimeModuleLoader } from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { afterAll, expect, test, vi } from 'vitest'
import './platform/compiler.ts'
import { defineApplicationUI, type IApplicationUI } from './application/contracts.ts'
import { applicationStateKey } from './application/update.ts'
import startApplication from './main.ts'
import type { PluginResourceBundle } from './resources.ts'

const uiEntry = '$:/plugins/test-ui/ui.js'
const uiBundle: PluginResourceBundle = {
  id: '$:/plugins/test-ui',
  bundleType: 'plugin',
  title: 'test-ui',
  enabled: true,
  manifest: { id: 'test-ui', version: '1.0.0', pluginDependencies: [], ui: uiEntry },
  entries: [{ id: uiEntry, content: { mimeType: 'application/javascript', data: '' }, fields: {} }]
}
const loader = new RuntimeModuleLoader(createRecordCatalog(uiBundle.entries), {
  runtimeCompiler: runtimeApi.readRuntimeCompiler()
})
runtimeInitializationApi.set([uiBundle], loader.catalog, loader)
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
  const importUi = vi.spyOn(loader, 'import').mockImplementationOnce(async () => {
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
