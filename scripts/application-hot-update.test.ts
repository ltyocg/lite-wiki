import { definePlugin, type DependencyResourceBundle, type PluginResourceBundle, ResourceStore } from '@lite-wiki/core'
import { createRuntimeModuleLoader, runtimeApi, systemMainPath } from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { JSDOM } from 'jsdom'
import { expect, test } from 'vitest'
import '../packages/core/src/platform/compiler.ts'
import { createStoreRuntimeCatalog } from '../packages/core/src/application/hot-reload.ts'
import startApplication, { type ApplicationRuntime } from '../packages/core/src/application/main.ts'
import { applicationRuntimeContext } from '../packages/core/src/application/runtime.ts'
import { installAdoptedStyleSheetsStub } from './lib/dom-stubs.ts'
import { createPluginManifest } from './lib/plugin-fixtures.ts'

test('应用热更新的插件重建、Shell 卸载、草稿保留、CSS 刷新、失败修复和订阅回收', async () => {
  const dom = new JSDOM('<!doctype html><html lang="en"><head></head><body></body></html>', {
    url: 'https://lite-wiki.test/'
  })
  installAdoptedStyleSheetsStub(dom.window.document)
  const descriptors = new Map<string, PropertyDescriptor | undefined>()
  for (const name of [
    'window',
    'document',
    'CSSStyleSheet',
    'navigator',
    'location',
    'MutationObserver',
    'HTMLElement',
    'HTMLScriptElement',
    'HTMLStyleElement',
    'HTMLHeadElement'
  ]) {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, value: Reflect.get(dom.window, name) })
  }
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
  const prefix = `$:/plugins/${shellId}/`
  const styleId = `${prefix}main.css`
  const plugin = resource(
    `${prefix}index.js`,
    `
  import { version } from 'dep'
  const {definePlugin} = globalThis.__liteWikiApplicationTest.kernel
  export default definePlugin({
    activate(context) {
      globalThis.__liteWikiApplicationTest.styleService = { version }
      globalThis.__liteWikiApplicationTest.events.push('activate:' + version)
      context.application.onReady(() => {
        globalThis.__liteWikiApplicationTest.events.push('ready:' + document.querySelector('.fixture-shell')?.dataset.version)
      }, { signal: context.signal })
      context.signal.addEventListener('abort', () => globalThis.__liteWikiApplicationTest.events.push('abort:' + version))
      const dispose = () => { globalThis.__liteWikiApplicationTest.styleService = undefined; globalThis.__liteWikiApplicationTest.events.push('cleanup:' + version) }
      return { dispose, shell: { async mount(shellContext) {
        const layout = await import('./layout.js')
        await layout.default(shellContext, { version })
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
  export default ({ signal, state }, services) => {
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
    entries: [resource(depId, 'export const version = \'v1\'', 'application/javascript', true)]
  }
  const shellBundle: PluginResourceBundle = {
    manifest: createPluginManifest(shellId as string, {
      version: '1' as string
    }),
    id: `$:/plugins/${shellId}`,
    bundleType: 'plugin',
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
  const initialStore = new ResourceStore([
    resource('$:/core/application.json', JSON.stringify({ plugins: [shellId] }), 'application/json'),
    resource(systemMainPath, 'export default globalThis.__liteWikiApplicationTest.start'),
    dependencyBundle,
    shellBundle,
    resource('用户文档', '# 用户数据', 'text/mdx')
  ])
  const loader = createRuntimeModuleLoader(createStoreRuntimeCatalog(initialStore), {
    runtimeCompiler: runtimeApi.readRuntimeCompiler()
  })
  runtimeInitializationApi.set(initialStore.exportItems(), loader.catalog, loader)
  const originalError = console.error
  const diagnostics: unknown[][] = []
  console.error = (...args) => {
    diagnostics.push(args)
  }
  try {
    const main = await loader.import(systemMainPath)
    await (main.default as () => Promise<ApplicationRuntime>)()
    expect(
      events.filter((event) => event.startsWith('ready:')),
      'Shell 挂载后才派发应用就绪事件'
    ).toStrictEqual(['ready:v1'])
    const store = applicationRuntimeContext.resourceStore
    const shell = () => dom.window.document.querySelector<HTMLElement>('.fixture-shell')!
    const input = dom.window.document.querySelector('input')!
    input.value = '尚未保存的草稿'
    input.dispatchEvent(new dom.window.Event('input'))
    const writeVersion = (version: string) =>
      store.writeResource(depId, {
        content: { mimeType: 'application/javascript', data: `export const version = '${version}'` },
        fields: {}
      })
    writeVersion('v2')
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(shell().dataset.version).toBe('v2')
    expect(shell().dataset.mounts).toBe('2')
    expect(dom.window.document.querySelector('input')?.value).toBe('尚未保存的草稿')
    expect(dom.window.document.querySelectorAll('.fixture-shell').length).toBe(1)
    expect(applicationRuntimeContext.resourceStore).toBe(store)
    expect(store.getResource('用户文档')?.content.data).toBe('# 用户数据')
    expect(events.indexOf('cleanup:v1') < events.indexOf('activate:v2')).toBeTruthy()
    dom.window.dispatchEvent(new dom.window.Event('fixture-event'))
    expect(events.filter((event) => event.startsWith('event:'))).toStrictEqual(['event:v2'])
    const stylesheet = dom.window.document.adoptedStyleSheets[0]!
    expect(stylesheet.cssRules[0]?.cssText ?? '').toMatch(/red/)
    store.writeResource(styleId, { content: { mimeType: 'text/css', data: 'body { color: blue }' }, fields: {} })
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(stylesheet.cssRules[0]?.cssText ?? '').toMatch(/blue/)
    expect(dom.window.document.adoptedStyleSheets[0], '热更新复用同一份样式表').toBe(stylesheet)
    expect(shell().dataset.mounts, '普通 stylesheet 更新不重挂 Shell').toBe('2')
    store.writeResource(`${prefix}fixture.module.css`, {
      content: { mimeType: 'text/css', data: '.root { color: green }' },
      fields: {}
    })
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(shell().dataset.css, '服务恢复之后才重新执行 CSS Module 的使用方').toBe('.root { color: green }')
    expect(dom.window.document.querySelector('input')?.value).toBe('尚未保存的草稿')
    store.deleteResource(depId)
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(shell().dataset.version).toBe('v1')
    store.writeResource(depId, {
      content: { mimeType: 'application/javascript', data: 'export const version = ;' },
      fields: {}
    })
    await expect(applicationRuntimeContext.hotUpdates.whenIdle()).rejects.toThrow(/Failed to compile/)
    expect(dom.window.document.querySelectorAll('.fixture-shell').length).toBe(0)
    expect(dom.window.document.querySelector('[data-lite-wiki="runtime-error"]')!.textContent!).toMatch(
      /Hot update failed/
    )
    expect(diagnostics.length).toBe(1)
    writeVersion('v3')
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(shell().dataset.version).toBe('v3')
    expect(dom.window.document.querySelector('[data-lite-wiki="runtime-error"]')).toBe(null)
    expect(dom.window.document.querySelector('input')?.value).toBe('尚未保存的草稿')
    const mounts = Number(shell().dataset.mounts)
    writeVersion('v4')
    writeVersion('v5')
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(shell().dataset.version).toBe('v5')
    expect(Number(shell().dataset.mounts), '同步批次内只重挂一次').toBe(mounts + 1)
    expect(events.filter((event) => event.startsWith('ready:')).at(-1), '重挂 Shell 后再次派发就绪事件').toBe(
      'ready:v5'
    )
    await latest!.dispose()
    expect(dom.window.document.querySelectorAll('.fixture-shell').length).toBe(0)
    expect(dom.window.document.adoptedStyleSheets.length, '应用释放后样式表随 Shell 卸载移除').toBe(0)
    const count = events.length
    dom.window.dispatchEvent(new dom.window.Event('fixture-event'))
    expect(events.length).toBe(count)
    writeVersion('v6')
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(loader.catalog.read(depId)?.content.data, '应用释放后取消资源订阅').toBe('export const version = \'v5\'')
  } finally {
    await latest?.dispose()
    await loader.dispose()
    console.error = originalError
    delete globals.__liteWikiApplicationTest
    dom.window.close()
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})
