// @vitest-environment jsdom

import { definePlugin, type DependencyResourceBundle, type PluginResourceBundle, ResourceStore } from '@lite-wiki/core'
import { createRecordCatalogFrom, runtimeApi, RuntimeModuleLoader, systemMainPath } from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { expect, test } from 'vitest'
import '../packages/core/src/platform/compiler.ts'
import startApplication, { type ApplicationRuntime } from '../packages/core/src/application/main.ts'
import { applicationRuntimeContext } from '../packages/core/src/application/runtime.ts'
import { installAdoptedStyleSheetsStub } from './lib/dom-stubs.ts'
import { createPluginManifest } from './lib/plugin-fixtures.ts'

test('应用热更新的插件重建、Shell 卸载、草稿保留、CSS 刷新、失败修复和订阅回收', async () => {
  document.documentElement.lang = 'en'
  installAdoptedStyleSheetsStub(document)
  const events: string[] = []
  let latest: ApplicationRuntime | undefined
  const globals = globalThis as unknown as Record<string, unknown>
  globals.__liteWikiApplicationTest = {
    events,
    kernel: { definePlugin },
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
  const shellId = 'hot-fixture-shell'
  const styleProviderManifest = createPluginManifest('z-hot-fixture-style-provider')
  const prefix = `$:/plugins/${shellId}/`
  const styleId = `${prefix}main.css`
  const plugin = resource(
    `${prefix}index.js`,
    `
  import { version } from 'dep'
  import mountLayout from './layout.js'
  const {definePlugin} = globalThis.__liteWikiApplicationTest.kernel
  export default definePlugin({
    activate(context) {
      globalThis.__liteWikiApplicationTest.events.push('activate:' + version)
      const cancelledReady = new AbortController()
      context.application.onReady(() => {
        const events = globalThis.__liteWikiApplicationTest.events
        context.application.onReady(() => events.push('ready:immediate:' + version), { signal: context.signal })
        events.push('ready:' + document.querySelector('.fixture-shell')?.dataset.version)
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
      return { shell: { mount(shellContext) {
        mountLayout(shellContext, { version })
      } } }
    }
  })

`,
    'application/javascript',
    true
  )
  const layout = resource(
    `${prefix}layout.js`,
    `
  import { version } from 'dep'
  import sheet from './main.css' with { type: 'css' }
  import styleInfo from './styles.js'
  export default ({ signal, lifetimeSignal, state }, services) => {
    if (state.mounts === undefined) {
      lifetimeSignal.addEventListener('abort', () => globalThis.__liteWikiApplicationTest.events.push('shell:session-end'), { once: true })
    }
    if (sheet && !document.adoptedStyleSheets.includes(sheet)) {
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
      signal.addEventListener('abort', () => {
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((candidate) => candidate !== sheet)
      }, { once: true })
    }
    state.mounts = (state.mounts ?? 0) + 1
    const element = document.createElement('main')
    element.className = 'fixture-shell'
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
    if (services.version !== version) throw new Error('stale injected service')
  }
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
  const shellBundle: PluginResourceBundle = {
    manifest: createPluginManifest(shellId, {
      version: '1',
      pluginDependencies: [styleProviderManifest.id]
    }),
    id: `$:/plugins/${shellId}`,
    bundleType: 'plugin',
    enabled: true,
    title: shellId,
    entries: [
      plugin,
      layout,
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
        styleProviderManifest.entry,
        `
      import { version } from 'dep'
      const fixture = globalThis.__liteWikiApplicationTest
      export default fixture.kernel.definePlugin({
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
        providerManifest.entry,
        `
        const { events, kernel } = globalThis.__liteWikiApplicationTest
        export const value = 42
        export default kernel.definePlugin({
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
    shellBundle,
    styleProviderBundle,
    providerBundle,
    resource('用户文档', '# 用户数据', 'text/mdx')
  ])
  const loader = new RuntimeModuleLoader(
    createRecordCatalogFrom(initialStore.listResources(), initialStore.listBundles()),
    { runtimeCompiler: runtimeApi.readRuntimeCompiler() }
  )
  runtimeInitializationApi.set(initialStore.exportItems(), loader.catalog, loader)
  const originalError = console.error
  const diagnostics: unknown[][] = []
  console.error = (...args) => {
    diagnostics.push(args)
  }
  try {
    const main = await loader.import(systemMainPath)
    await (main.default as () => Promise<ApplicationRuntime>)()
    expect(latest?.plugins.map(({ id }) => id)).toStrictEqual([shellId, styleProviderManifest.id])
    expect((await loader.import(providerManifest.entry)).value).toBe(42)
    expect(events).not.toContain('provider:activate')
    expect(
      events.filter((event) => event.startsWith('ready:')),
      'Shell 挂载后才派发就绪事件；已就绪时同步通知，等待中取消的回调不会执行'
    ).toStrictEqual(['ready:immediate:v1', 'ready:v1'])
    const store = applicationRuntimeContext.resourceStore
    const shell = () => document.querySelector<HTMLElement>('.fixture-shell')!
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
    expect(shell().dataset.version).toBe('v2')
    expect(shell().dataset.mounts).toBe('2')
    expect(document.querySelector('input')?.value).toBe('尚未保存的草稿')
    expect(document.querySelectorAll('.fixture-shell').length).toBe(1)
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
    expect(shell().dataset.mounts, '普通 stylesheet 更新不重挂 Shell').toBe('2')
    store.writeResource(`${prefix}fixture.module.css`, {
      content: { mimeType: 'text/css', data: '.root { color: green }' },
      fields: {}
    })
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(shell().dataset.css, '服务恢复之后才重新执行 CSS Module 的使用方').toBe('.root { color: green }')
    expect(document.querySelector('input')?.value).toBe('尚未保存的草稿')
    store.deleteResource(depId)
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(shell().dataset.version).toBe('v1')
    store.writeResource(depId, {
      content: { mimeType: 'application/javascript', data: 'export const version = ;' },
      fields: {}
    })
    await expect(applicationRuntimeContext.hotUpdates.whenIdle()).rejects.toThrow(/Failed to compile/)
    expect(document.querySelectorAll('.fixture-shell').length).toBe(0)
    expect(document.querySelector('[data-lite-wiki="runtime-error"]')!.textContent!).toMatch(/Hot update failed/)
    expect(diagnostics.length).toBe(1)
    writeVersion('v3')
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(shell().dataset.version).toBe('v3')
    expect(document.querySelector('[data-lite-wiki="runtime-error"]')).toBe(null)
    expect(document.querySelector('input')?.value).toBe('尚未保存的草稿')
    const mounts = Number(shell().dataset.mounts)
    writeVersion('v4')
    writeVersion('v5')
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(shell().dataset.version).toBe('v5')
    expect(Number(shell().dataset.mounts), '同步批次内只重挂一次').toBe(mounts + 1)
    expect(events.filter((event) => event.startsWith('ready:')).at(-1), '重挂 Shell 后再次派发就绪事件').toBe(
      'ready:v5'
    )
    const providerEvents = () => events.filter((event) => event.startsWith('provider:'))
    store.writeBundle(providerBundle.id, { ...providerBundle, enabled: true })
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(latest?.plugins.map(({ id }) => id)).toStrictEqual([providerManifest.id, shellId, styleProviderManifest.id])
    expect(providerEvents()).toStrictEqual(['provider:activate'])
    store.writeBundle(providerBundle.id, providerBundle)
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(latest?.plugins.map(({ id }) => id)).toStrictEqual([shellId, styleProviderManifest.id])
    expect(providerEvents()).toStrictEqual(['provider:activate', 'provider:stop'])
    store.writeResource(providerManifest.entry, {
      content: { mimeType: 'application/javascript', data: 'throw new Error(\'disabled entry must not be evaluated\')' },
      fields: {}
    })
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(providerEvents()).toStrictEqual(['provider:activate', 'provider:stop'])
    store.writeBundle(styleProviderBundle.id, { ...styleProviderBundle, enabled: false })
    await expect(applicationRuntimeContext.hotUpdates.whenIdle()).rejects.toThrow(
      `Plugin dependency is missing or disabled: ${shellId} -> ${styleProviderManifest.id}`
    )
    expect(document.querySelector('.fixture-shell')).toBe(null)
    store.writeBundle(styleProviderBundle.id, styleProviderBundle)
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(shell().dataset.css).toBe('.root { color: green }')
    expect(document.querySelector('input')?.value).toBe('尚未保存的草稿')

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
          installedManifest.entry,
          `
        import { version } from 'dep'
        const { events, kernel } = globalThis.__liteWikiApplicationTest
        export default kernel.definePlugin({ activate({ onDispose }) {
          events.push('installed:' + version)
          onDispose(() => events.push('installed:stop'))
        } })
      `,
          'application/javascript',
          true
        )
      ]
    }
    store.installPlugin([installed], { enabled: true })
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(latest?.plugins.map(({ id }) => id)).toContain(installedManifest.id)
    expect(events).toContain('installed:v5')
    expect(() => store.removePlugin(styleProviderManifest.id)).toThrow(/is required by/)
    store.removePlugin(installedManifest.id)
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(latest?.plugins.map(({ id }) => id)).not.toContain(installedManifest.id)
    expect(events.filter((event) => event.startsWith('installed:'))).toEqual(['installed:v5', 'installed:stop'])
    expect(shell().dataset.version).toBe('v5')

    expect(events).not.toContain('shell:session-end')
    const stop = latest!.stop()
    expect(latest!.stop()).toBe(stop)
    await stop
    expect(events.filter((event) => event === 'shell:session-end')).toHaveLength(1)
    expect(document.querySelectorAll('.fixture-shell').length).toBe(0)
    expect(document.adoptedStyleSheets.length, '应用释放后样式表随 Shell 卸载移除').toBe(0)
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
