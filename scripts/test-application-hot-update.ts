import { definePlugin, type DependencyResourceBundle, type PluginResourceBundle, ResourceStore } from '@lite-wiki/core'
import { createRuntimeModuleLoader, runtimeApi, systemMainPath } from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { JSDOM } from 'jsdom'
import assert from 'node:assert/strict'
import { createStoreRuntimeCatalog } from '../packages/core/src/hot-reload.ts'
import startApplication, { type ApplicationRuntime } from '../packages/core/src/main.ts'
import { applicationRuntimeContext } from '../packages/core/src/runtime.ts'
import { createPluginManifest } from './lib/plugin-fixtures.ts'
import '../packages/core/src/compiler.ts'

const dom = new JSDOM('<!doctype html><html lang="en"><head></head><body></body></html>', {
  url: 'https://lite-wiki.test/'
})
// jsdom 缺少 adoptedStyleSheets；提供可读写的桩，使样式表挂载状态可以被断言。
const adoptedStyleSheets: CSSStyleSheet[] = []
Object.defineProperty(dom.window.document, 'adoptedStyleSheets', {
  configurable: true,
  get: () => adoptedStyleSheets,
  set: (sheets: readonly CSSStyleSheet[]) => {
    adoptedStyleSheets.length = 0
    adoptedStyleSheets.push(...sheets)
  }
})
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
  entries: [resource(depId, "export const version = 'v1'", 'application/javascript', true)]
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
runtimeInitializationApi.setRuntimeBridge(initialStore.exportItems(), loader.catalog, loader)
const originalError = console.error
const diagnostics: unknown[][] = []
console.error = (...args) => {
  diagnostics.push(args)
}
try {
  const main = await loader.import(systemMainPath)
  await (main.default as () => Promise<ApplicationRuntime>)()
  assert.deepEqual(
    events.filter((event) => event.startsWith('ready:')),
    ['ready:v1'],
    'Shell 挂载后才派发应用就绪事件'
  )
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
  assert.equal(shell().dataset.version, 'v2')
  assert.equal(shell().dataset.mounts, '2')
  assert.equal(dom.window.document.querySelector('input')?.value, '尚未保存的草稿')
  assert.equal(dom.window.document.querySelectorAll('.fixture-shell').length, 1)
  assert.equal(applicationRuntimeContext.resourceStore, store)
  assert.equal(store.getResource('用户文档')?.content.data, '# 用户数据')
  assert.ok(events.indexOf('cleanup:v1') < events.indexOf('activate:v2'))
  dom.window.dispatchEvent(new dom.window.Event('fixture-event'))
  assert.deepEqual(
    events.filter((event) => event.startsWith('event:')),
    ['event:v2']
  )
  const stylesheet = dom.window.document.adoptedStyleSheets[0]!
  assert.match(stylesheet.cssRules[0]?.cssText ?? '', /red/)
  store.writeResource(styleId, { content: { mimeType: 'text/css', data: 'body { color: blue }' }, fields: {} })
  await applicationRuntimeContext.hotUpdates.whenIdle()
  assert.match(stylesheet.cssRules[0]?.cssText ?? '', /blue/)
  assert.equal(dom.window.document.adoptedStyleSheets[0], stylesheet, '热更新复用同一份样式表')
  assert.equal(shell().dataset.mounts, '2', '普通 stylesheet 更新不重挂 Shell')
  store.writeResource(`${prefix}fixture.module.css`, {
    content: { mimeType: 'text/css', data: '.root { color: green }' },
    fields: {}
  })
  await applicationRuntimeContext.hotUpdates.whenIdle()
  assert.equal(shell().dataset.css, '.root { color: green }', '服务恢复之后才重新执行 CSS Module 的使用方')
  assert.equal(dom.window.document.querySelector('input')?.value, '尚未保存的草稿')
  store.deleteResource(depId)
  await applicationRuntimeContext.hotUpdates.whenIdle()
  assert.equal(shell().dataset.version, 'v1')
  store.writeResource(depId, {
    content: { mimeType: 'application/javascript', data: 'export const version = ;' },
    fields: {}
  })
  await assert.rejects(applicationRuntimeContext.hotUpdates.whenIdle(), /Failed to compile/)
  assert.equal(dom.window.document.querySelectorAll('.fixture-shell').length, 0)
  assert.match(dom.window.document.querySelector('[data-lite-wiki="runtime-error"]')!.textContent!, /热更新失败/)
  assert.equal(diagnostics.length, 1)
  writeVersion('v3')
  await applicationRuntimeContext.hotUpdates.whenIdle()
  assert.equal(shell().dataset.version, 'v3')
  assert.equal(dom.window.document.querySelector('[data-lite-wiki="runtime-error"]'), null)
  assert.equal(dom.window.document.querySelector('input')?.value, '尚未保存的草稿')
  const mounts = Number(shell().dataset.mounts)
  writeVersion('v4')
  writeVersion('v5')
  await applicationRuntimeContext.hotUpdates.whenIdle()
  assert.equal(shell().dataset.version, 'v5')
  assert.equal(Number(shell().dataset.mounts), mounts + 1, '同步批次内只重挂一次')
  assert.equal(events.filter((event) => event.startsWith('ready:')).at(-1), 'ready:v5', '重挂 Shell 后再次派发就绪事件')
  await latest!.dispose()
  assert.equal(dom.window.document.querySelectorAll('.fixture-shell').length, 0)
  assert.equal(dom.window.document.adoptedStyleSheets.length, 0, '应用释放后样式表随 Shell 卸载移除')
  const count = events.length
  dom.window.dispatchEvent(new dom.window.Event('fixture-event'))
  assert.equal(events.length, count)
  writeVersion('v6')
  await applicationRuntimeContext.hotUpdates.whenIdle()
  assert.equal(loader.catalog.read(depId)?.content.data, "export const version = 'v5'", '应用释放后取消资源订阅')
  console.log('应用热更新的插件重建、Shell 卸载、草稿保留、CSS 刷新、失败修复和订阅回收测试通过。')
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
