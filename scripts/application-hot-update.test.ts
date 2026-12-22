// @vitest-environment jsdom
import {
  createPluginPackageManager,
  defineApplicationUI,
  definePluginLifecycle,
  type DependencyResourceBundle,
  type PluginResourceBundle,
  ResourceStore
} from '@lite-wiki/core'
import { createRecordCatalogFrom, getRuntimeApi, RuntimeModuleLoader, systemMainPath } from '@lite-wiki/runtime'
import { getRuntimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { expect, test, vi } from 'vitest'
import '../packages/core/src/platform/compiler.ts'
import { applicationRuntimeContext } from '../packages/core/src/application/runtime.ts'
import type { ApplicationRuntime } from '../packages/core/src/application/update.ts'
import startApplication from '../packages/core/src/main.ts'
import {
  installAdoptedStyleSheetsStub,
  installAttributeStyleMapStub,
  installDialogStub,
  installPopoverStub
} from './lib/dom-stubs.ts'
import { createPluginManifest } from './lib/plugin-fixtures.ts'

test('应用热更新的插件重建、主界面卸载、草稿保留、CSS 刷新、失败修复和订阅回收', async () => {
  document.documentElement.lang = 'en'
  installAdoptedStyleSheetsStub(document)
  installAttributeStyleMapStub(document)
  installDialogStub(document)
  installPopoverStub(document)
  const events: string[] = []
  let latest: ApplicationRuntime | undefined
  const globals = globalThis as unknown as Record<string, unknown>
  globals.__liteWikiApplicationTest = {
    events,
    kernel: { defineApplicationUI, definePluginLifecycle },
    start: async () => {
      latest = await startApplication()
      return latest
    }
  }
  const resource = (id: string, data: string, mimeType = 'application/javascript', readonly = false) => ({
    id,
    readonly,
    content: { mimeType, data },
    fields: {}
  })
  const depId = '$:/dependencies/dep.js'
  const uiId = 'hot-fixture-ui'
  const styleProviderManifest = createPluginManifest('z-hot-fixture-style-provider')
  const prefix = `$:/plugins/${uiId}/`
  const styleId = `${prefix}main.css`
  const uiEntry = `${prefix}ui.js`
  const plugin = resource(
    `${prefix}lifecycle.js`,
    `
  import { version } from 'dep'
  const {definePluginLifecycle} = globalThis.__liteWikiApplicationTest.kernel
  export default definePluginLifecycle({
    activate(context) {
      globalThis.__liteWikiApplicationTest.events.push('activate:' + version)
      const cancelledReady = new AbortController()
      context.application.onReady(() => {
        const events = globalThis.__liteWikiApplicationTest.events
        context.application.onReady(() => events.push('ready:immediate:' + version), { signal: context.signal })
        events.push('ready:' + document.querySelector('.fixture-ui')?.dataset.version)
      }, { signal: context.signal })
      context.application.onReady(() => {
        globalThis.__liteWikiApplicationTest.events.push('ready:cancelled:' + version)
      }, { signal: cancelledReady.signal })
      cancelledReady.abort()
      context.signal.addEventListener('abort', () => globalThis.__liteWikiApplicationTest.events.push('abort:' + version), { once: true })
      context.onDispose(async () => {
        await Promise.resolve()
        if (globalThis.__liteWikiApplicationTest.styleService?.version !== version) throw new Error('provider stopped too soon')
        globalThis.__liteWikiApplicationTest.events.push('cleanup:' + version)
      })
    }
  })

`,
    'application/javascript',
    true
  )
  const uiModule = resource(
    uiEntry,
    `
  import { version } from 'dep'
  import sheet from './main.css' with { type: 'css' }
  import styleInfo from './styles.js'
  import.meta.hot.accept()
  const { defineApplicationUI } = globalThis.__liteWikiApplicationTest.kernel
  export default defineApplicationUI({ mount({ application, signal, sessionSignal, state }) {
    if (application.listEnabledPlugins().some(({ id }) => id === 'hot-fixture-alternative-ui'))
      throw new Error('The unselected UI must not be in the enabled list.')
    if (state.mounts === undefined) {
      sessionSignal.addEventListener('abort', () => globalThis.__liteWikiApplicationTest.events.push('ui:session-end'), { once: true })
    }
    if (sheet && !document.adoptedStyleSheets.includes(sheet)) {
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
      signal.addEventListener('abort', () => {
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((candidate) => candidate !== sheet)
      }, { once: true })
    }
    state.mounts = (state.mounts ?? 0) + 1
    const element = document.createElement('main')
    element.className = 'fixture-ui'
    element.dataset.version = version
    element.dataset.css = styleInfo.css
    if (styleInfo.serviceVersion !== version) throw new Error('stale style service')
    element.dataset.mounts = String(state.mounts)
    const input = document.createElement('input')
    input.value = state.draft ?? ''
    input.addEventListener('input', () => { state.draft = input.value }, { signal })
    window.addEventListener('fixture-event', () => globalThis.__liteWikiApplicationTest.events.push('event:' + version), { signal })
    element.append(input)
    document.body.append(element)
    signal.addEventListener('abort', () => element.remove(), { once: true })
  } })
`,
    'application/javascript',
    true
  )
  const dependencyBundle: DependencyResourceBundle = {
    id: '$:/dependencies/dep',
    bundleType: 'dependency',
    title: 'dep',
    version: '1',
    moduleAliases: { dep: depId },
    entries: [resource(depId, "export const version = 'v1'", 'application/javascript', true)]
  }
  const uiBundle: PluginResourceBundle = {
    manifest: createPluginManifest(uiId, {
      version: '1',
      ui: uiEntry,
      pluginDependencies: [styleProviderManifest.id]
    }),
    id: `$:/plugins/${uiId}`,
    bundleType: 'plugin',
    enabled: true,
    title: uiId,
    entries: [
      plugin,
      uiModule,
      resource(styleId, 'body { color: red }', 'text/css'),
      resource(`${prefix}fixture.module.css`, '.root { color: red }', 'text/css'),
      resource(
        `${prefix}styles.js`,
        `import css from './fixture.module.css' with {type:'text'}; import {version} from 'dep';
      const service = globalThis.__liteWikiApplicationTest.styleService;
      if (!service) throw new Error('style service must be restored before module execution');
      export default { css, serviceVersion: service.version, version }`
      )
    ]
  }
  const styleProviderBundle: PluginResourceBundle = {
    id: `$:/plugins/${styleProviderManifest.id}`,
    bundleType: 'plugin',
    enabled: true,
    title: styleProviderManifest.id,
    manifest: styleProviderManifest,
    entries: [
      resource(
        styleProviderManifest.activate,
        `
      import { version } from 'dep'
      const fixture = globalThis.__liteWikiApplicationTest
      export default fixture.kernel.definePluginLifecycle({
        async activate({ signal }) {
          await Promise.resolve()
          signal.throwIfAborted()
          fixture.styleService = { version }
          signal.addEventListener('abort', () => { fixture.styleService = undefined }, { once: true })
        }
      })
    `
      )
    ]
  }
  const providerManifest = createPluginManifest('hot-fixture-provider')
  const providerBundle: PluginResourceBundle = {
    id: `$:/plugins/${providerManifest.id}`,
    bundleType: 'plugin',
    enabled: false,
    title: providerManifest.id,
    manifest: providerManifest,
    entries: [
      resource(
        providerManifest.activate,
        `
        const { events, kernel } = globalThis.__liteWikiApplicationTest
        export const value = 42
        export default kernel.definePluginLifecycle({
          activate({ signal }) {
            events.push('provider:activate')
            signal.addEventListener('abort', () => events.push('provider:stop'), { once: true })
          }
        })
        `
      )
    ]
  }
  const initialStore = new ResourceStore([
    resource(systemMainPath, 'export default globalThis.__liteWikiApplicationTest.start'),
    dependencyBundle,
    uiBundle,
    styleProviderBundle,
    providerBundle,
    resource('用户文档', '# 用户数据', 'text/mdx')
  ])
  const loader = new RuntimeModuleLoader(
    createRecordCatalogFrom(initialStore.listResources(), initialStore.listBundles()),
    { runtimeCompiler: getRuntimeApi().readRuntimeCompiler() }
  )
  getRuntimeInitializationApi().set(initialStore.exportItems(), loader.catalog, loader)
  const originalError = console.error
  const diagnostics: unknown[][] = []
  console.error = (...args) => {
    diagnostics.push(args)
  }
  try {
    const main = await loader.import(systemMainPath)
    await (main.default as () => Promise<ApplicationRuntime>)()
    expect(latest?.plugins.map(({ id }) => id)).toStrictEqual([uiId, styleProviderManifest.id])
    expect((await loader.import(providerManifest.activate)).value).toBe(42)
    expect(events).not.toContain('provider:activate')
    expect(
      events.filter((event) => event.startsWith('ready:')),
      '主界面挂载后才派发就绪事件；已就绪时同步通知，等待中取消的回调不会执行'
    ).toStrictEqual(['ready:immediate:v1', 'ready:v1'])
    const store = applicationRuntimeContext.resourceStore
    const ui = () => document.querySelector<HTMLElement>('.fixture-ui')!
    const input = document.querySelector('input')!
    input.value = '尚未保存的草稿'
    input.dispatchEvent(new Event('input'))
    const writeVersion = (version: string) =>
      store.writeResource(depId, {
        content: { mimeType: 'application/javascript', data: `export const version = '${version}'` },
        fields: {}
      })
    writeVersion('v2')
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(ui().dataset.version).toBe('v2')
    expect(ui().dataset.mounts).toBe('2')
    expect(document.querySelector('input')?.value).toBe('尚未保存的草稿')
    expect(document.querySelectorAll('.fixture-ui').length).toBe(1)
    expect(applicationRuntimeContext.resourceStore).toBe(store)
    expect(store.getResource('用户文档')?.content.data).toBe('# 用户数据')
    expect(events.indexOf('cleanup:v1') < events.indexOf('activate:v2')).toBeTruthy()
    window.dispatchEvent(new Event('fixture-event'))
    expect(events.filter((event) => event.startsWith('event:'))).toStrictEqual(['event:v2'])
    const stylesheet = document.adoptedStyleSheets[0]!
    expect(stylesheet.cssRules[0]?.cssText ?? '').toMatch(/red/)
    store.writeResource(styleId, { content: { mimeType: 'text/css', data: 'body { color: blue }' }, fields: {} })
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(stylesheet.cssRules[0]?.cssText ?? '').toMatch(/blue/)
    expect(document.adoptedStyleSheets[0], '热更新复用同一份样式表').toBe(stylesheet)
    expect(ui().dataset.mounts, '普通 stylesheet 更新不重挂主界面').toBe('2')
    store.writeResource(`${prefix}fixture.module.css`, {
      content: { mimeType: 'text/css', data: '.root { color: green }' },
      fields: {}
    })
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(ui().dataset.css, '服务恢复之后才重新执行 CSS Module 的使用方').toBe('.root { color: green }')
    expect(document.querySelector('input')?.value).toBe('尚未保存的草稿')
    store.deleteResource(depId)
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(ui().dataset.version).toBe('v1')
    store.writeResource(depId, {
      content: { mimeType: 'application/javascript', data: 'export const version = ;' },
      fields: {}
    })
    await expect(applicationRuntimeContext.hotUpdates.whenIdle()).rejects.toThrow(/Failed to compile/)
    expect(document.querySelectorAll('.fixture-ui').length).toBe(0)
    const runtimeErrorTag = 'lw-runtime-error'
    const errorElement = document.querySelector(runtimeErrorTag)
    expect(errorElement).toBeInstanceOf(window.customElements.get(runtimeErrorTag)!)
    expect(errorElement?.shadowRoot?.querySelector('[role="alert"]')?.textContent).toMatch(/Hot update failed/)
    expect(diagnostics.length).toBe(1)
    writeVersion('v3')
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(ui().dataset.version).toBe('v3')
    expect(document.querySelector(runtimeErrorTag)).toBeNull()
    expect(document.querySelector('input')?.value).toBe('尚未保存的草稿')
    const mounts = Number(ui().dataset.mounts)
    writeVersion('v4')
    writeVersion('v5')
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(ui().dataset.version).toBe('v5')
    expect(Number(ui().dataset.mounts), '同步批次内只重挂一次').toBe(mounts + 1)
    expect(events.filter((event) => event.startsWith('ready:')).at(-1), '重挂主界面后再次派发就绪事件').toBe('ready:v5')
    const providerEvents = () => events.filter((event) => event.startsWith('provider:'))
    store.writeBundle(providerBundle.id, { ...providerBundle, enabled: true })
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(latest?.plugins.map(({ id }) => id)).toStrictEqual([providerManifest.id, uiId, styleProviderManifest.id])
    expect(providerEvents()).toStrictEqual(['provider:activate'])
    store.writeBundle(providerBundle.id, providerBundle)
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(latest?.plugins.map(({ id }) => id)).toStrictEqual([uiId, styleProviderManifest.id])
    expect(providerEvents()).toStrictEqual(['provider:activate', 'provider:stop'])
    store.writeResource(providerManifest.activate, {
      content: { mimeType: 'application/javascript', data: "throw new Error('disabled entry must not be evaluated')" },
      fields: {}
    })
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(providerEvents()).toStrictEqual(['provider:activate', 'provider:stop'])
    store.writeBundle(styleProviderBundle.id, { ...styleProviderBundle, enabled: false })
    await expect(applicationRuntimeContext.hotUpdates.whenIdle()).rejects.toThrow(
      `Plugin dependency is missing or disabled: ${uiId} -> ${styleProviderManifest.id}`
    )
    expect(document.querySelector('.fixture-ui')).toBe(null)
    store.writeBundle(styleProviderBundle.id, styleProviderBundle)
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(ui().dataset.css).toBe('.root { color: green }')
    expect(document.querySelector('input')?.value).toBe('尚未保存的草稿')

    const mountsBeforeInvalidUI = Number(ui().dataset.mounts)
    store.writeResource(uiEntry, {
      content: { mimeType: 'application/javascript', data: 'export default {}' },
      fields: {}
    })
    await expect(applicationRuntimeContext.hotUpdates.whenIdle()).rejects.toThrow(`Invalid Application UI: ${uiId}`)
    expect(ui()).toBeNull()
    expect(events.slice(-3)).toEqual(['activate:v5', 'abort:v5', 'cleanup:v5'])
    store.deleteResource(uiEntry)
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(Number(ui().dataset.mounts)).toBe(mountsBeforeInvalidUI + 1)
    expect(document.querySelector('input')?.value).toBe('尚未保存的草稿')

    const currentUI = ui()
    const revision = store.revision
    const packages = createPluginPackageManager(store)
    expect(() => packages.setEnabled([uiId], false)).toThrow('Expected at least one enabled Application UI.')
    expect(() => packages.uninstall(uiId)).toThrow('Expected at least one enabled Application UI.')
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(store.revision).toBe(revision)
    expect(ui()).toBe(currentUI)

    // 直接编辑快照不是包管理操作；运行时仍能报告并恢复无效组合。
    store.writeBundle(uiBundle.id, { ...uiBundle, enabled: false })
    await expect(applicationRuntimeContext.hotUpdates.whenIdle()).rejects.toThrow(
      'Expected at least one enabled Application UI.'
    )
    expect(ui()).toBeNull()
    store.writeBundle(uiBundle.id, uiBundle)
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(ui().dataset.version).toBe('v5')

    const installedManifest = {
      ...createPluginManifest('hot-fixture-installed'),
      pluginDependencies: [styleProviderManifest.id],
      dependencyRequirements: { dep: { version: dependencyBundle.version, modules: { dep: depId } } }
    }
    const installed: PluginResourceBundle = {
      id: `$:/plugins/${installedManifest.id}`,
      bundleType: 'plugin',
      title: installedManifest.id,
      enabled: false,
      readonly: true,
      manifest: installedManifest,
      entries: [
        resource(
          installedManifest.activate,
          `
        import { version } from 'dep'
        const { events, kernel } = globalThis.__liteWikiApplicationTest
        export default kernel.definePluginLifecycle({ activate({ onDispose }) {
          events.push('installed:' + version)
          onDispose(() => events.push('installed:stop'))
        } })
      `,
          'application/javascript',
          true
        )
      ]
    }
    packages.install([installed], { enabled: true })
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(latest?.plugins.map(({ id }) => id)).toContain(installedManifest.id)
    expect(events).toContain('installed:v5')
    expect(() => packages.uninstall(styleProviderManifest.id)).toThrow(/is required by/)
    packages.uninstall(installedManifest.id)
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(latest?.plugins.map(({ id }) => id)).not.toContain(installedManifest.id)
    expect(events.filter((event) => event.startsWith('installed:'))).toEqual(['installed:v5', 'installed:stop'])
    expect(ui().dataset.version).toBe('v5')

    const alternativeId = 'hot-fixture-alternative-ui'
    const alternativeEntry = `$:/plugins/${alternativeId}/ui.js`
    const alternativeLifecycleEntry = `$:/plugins/${alternativeId}/lifecycle.js`
    const alternativeManifest = createPluginManifest(alternativeId, {
      ui: alternativeEntry,
      prepare: alternativeLifecycleEntry
    })
    const alternative: PluginResourceBundle = {
      id: `$:/plugins/${alternativeId}`,
      bundleType: 'plugin',
      title: alternativeId,
      readonly: true,
      enabled: false,
      manifest: alternativeManifest,
      entries: [
        resource(
          alternativeLifecycleEntry,
          `
          const { events, kernel } = globalThis.__liteWikiApplicationTest
          events.push('alternative:lifecycle-loaded')
          export default kernel.definePluginLifecycle({
            prepare() { events.push('alternative:prepare') },
            async activate() { await import('./activation-only.js') }
          })
        `,
          'application/javascript',
          true
        ),
        resource(
          `$:/plugins/${alternativeId}/activation-only.js`,
          'throw new Error("未选择的插件不能求值仅供激活的依赖")',
          'application/javascript',
          true
        ),
        resource(alternativeEntry, 'throw new Error("未选择的插件不能求值挂载入口")', 'application/javascript', true)
      ]
    }
    const mountsBeforeChoice = events.filter((event) => event === 'activate:v5').length
    packages.install([alternative], { enabled: true })
    const choosing = applicationRuntimeContext.hotUpdates.whenIdle()
    const choice = await vi.waitFor(() => {
      const button = document
        .querySelector('lw-ui-choice')
        ?.shadowRoot?.querySelector<HTMLButtonElement>(`dialog[open] button[value="${uiId}"]`)
      expect(button).toBeDefined()
      expect(button).not.toBeNull()
      return button!
    })
    expect(ui()).toBeNull()
    expect(events.filter((event) => event === 'alternative:lifecycle-loaded')).toHaveLength(1)
    expect(events.filter((event) => event === 'alternative:prepare')).toHaveLength(1)
    choice.click()
    await choosing
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(events.filter((event) => event === 'activate:v5')).toHaveLength(mountsBeforeChoice + 1)
    expect(store.getBundle(alternative.id)).toMatchObject({ enabled: false })
    expect(document.querySelector('input')?.value).toBe('尚未保存的草稿')

    expect(events).not.toContain('ui:session-end')
    expect(document.querySelector('lw-ui-choice-save')).not.toBeNull()
    const stop = latest!.stop()
    expect(latest!.stop()).toBe(stop)
    await stop
    expect(events.filter((event) => event === 'ui:session-end')).toHaveLength(1)
    expect(document.querySelectorAll('.fixture-ui').length).toBe(0)
    expect(document.querySelector('lw-ui-choice-save')).toBeNull()
    expect(document.adoptedStyleSheets.length, '应用释放后样式表随主界面卸载移除').toBe(0)
    const count = events.length
    window.dispatchEvent(new Event('fixture-event'))
    expect(events.length).toBe(count)
    writeVersion('v6')
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(loader.catalog.read(depId)?.content.data, '应用释放后取消资源订阅').toBe("export const version = 'v5'")
  } finally {
    await latest?.stop()
    await loader.close()
    console.error = originalError
    delete globals.__liteWikiApplicationTest
    Reflect.deleteProperty(document, 'adoptedStyleSheets')
    document.documentElement.removeAttribute('lang')
  }
})
