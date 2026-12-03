import { dependencyChunkPrefix, isPluginResourceBundle, ResourceStore } from '@lite-wiki/core'
import {
  createRecordCatalogFrom,
  iterateModuleRequests,
  runtimeApi,
  type RuntimeApi,
  runtimeCompilerResourceId,
  runtimeGlobalSymbolDescription,
  RuntimeModuleLoader
} from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { documentsBundleId, wikiContentModuleId, wikiContentModuleProviderId } from '@lite-wiki/wiki-domain/helpers'
import { JSDOM } from 'jsdom'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import { expect, test } from 'vitest'
import { applicationStateKey } from '../packages/core/src/application/update.ts'
import type { PreviewRequest } from '../packages/core/src/preview/compiler.ts'
import { createPreviewEngine } from '../packages/core/src/preview/engine.ts'
import type { PreviewWorkerRequest, PreviewWorkerResponse } from '../packages/core/src/preview/worker.ts'
import { buildLiteWiki } from './lib/build-lite-wiki.ts'
import { installAdoptedStyleSheetsStub } from './lib/dom-stubs.ts'
import { defaultFirstPartyPluginRoots } from './lib/first-party-plugin-catalog.ts'
import { fixtureComponent, fixtureDocument, fixtureStyle, fixtureWiki } from './lib/wiki-preview-fixtures.ts'

// 覆盖实际交付的 HTML：压缩模块必须能由同一 HTML 中的编译器再次处理。
test('实际 HTML 的插件激活、内嵌编译器与函数包装', async () => {
  const reactPluginId = '@lite-wiki/react'
  const uiId = '@lite-wiki/wiki-ui'
  const cssPluginId = '@lite-wiki/css-modules'
  const pluginPackages = defaultFirstPartyPluginRoots.filter(({ manifest }) => manifest.id === uiId)
  const outputFile = await buildLiteWiki({ outputFileName: 'lite-wiki.runtime-test.html', pluginPackages })
  const dom = new JSDOM(await fs.readFile(outputFile, 'utf8'), {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'file:///lite-wiki.html'
  })
  const snapshot = dom.window.document.querySelector('script[data-lite-wiki="store"]')?.textContent
  expect(snapshot).toBeTruthy()
  const store = ResourceStore.fromSnapshot(JSON.parse(snapshot!))
  expect(store.getResource('$:/core/application.json')).toBeNull()
  const pluginBundles = store.listBundles().filter(isPluginResourceBundle)
  const dependencies = [cssPluginId, '@lite-wiki/mdx', reactPluginId, '@lite-wiki/wiki-domain']
  expect(pluginBundles.map(({ manifest }) => manifest.id).sort()).toStrictEqual([...dependencies, uiId])
  expect(
    pluginBundles.every(({ enabled }) => enabled),
    '构建会启用选中主界面的所有插件依赖'
  ).toBe(true)
  expect(pluginBundles.find(({ manifest }) => manifest.id === uiId)?.manifest.pluginDependencies).toStrictEqual(
    dependencies
  )
  const { documents } = JSON.parse(
    await fs.readFile(new URL('../content/documents.json', import.meta.url), 'utf8')
  ) as {
    documents: { id: string }[]
  }
  const documentEntries = store.getBundle(documentsBundleId)!.entries
  expect(documentEntries.map(({ id }) => id)).toStrictEqual(documents.map(({ id }) => id))
  expect(documentEntries.every(({ fields }) => !Object.hasOwn(fields, 'order'))).toBe(true)
  expect(
    store.listResources().some((record) => /\/build\.(?:js|ts)$/.test(record.id)),
    'Build Host 入口不进入应用资源目录'
  ).toBe(false)
  const compilerRecord = store.getResource(runtimeCompilerResourceId)
  expect(compilerRecord).toBeTruthy()
  runtimeInitializationApi.clear()
  vm.runInThisContext(compilerRecord!.content.data, { filename: runtimeCompilerResourceId })
  const compiler = runtimeApi.readRuntimeCompiler()
  const catalog = createRecordCatalogFrom(store.listResources(), store.listBundles())
  expect(catalog.resolve(`${uiId}/link`)?.id).toBe(`$:/plugins/${uiId}/ui/link.js`)
  const reactBundle = pluginBundles.find(({ manifest }) => manifest.id === reactPluginId)
  expect(reactBundle?.entries.every((entry) => entry.id.startsWith('$:/plugins/@lite-wiki/react/'))).toBeTruthy()
  expect(reactBundle?.moduleAliases?.['@lite-wiki/react/hooks']).toBe('$:/plugins/@lite-wiki/react/hooks.js')
  for (const { manifest } of pluginBundles) {
    if (manifest.id === cssPluginId) {
      expect(manifest.entry).toBe(`$:/plugins/${cssPluginId}/index.js`)
    } else {
      expect(manifest).not.toHaveProperty('entry')
      expect(store.getResource(`$:/plugins/${manifest.id}/index.js`)).toBeNull()
    }
    if (manifest.id === uiId) {
      expect(manifest.ui).toBe(`$:/plugins/${uiId}/ui/index.js`)
      expect(store.getResource(manifest.ui!)?.content.mimeType).toBe('application/javascript')
      expect(manifest.contentModules).toBeUndefined()
      continue
    }
    expect(manifest.ui).toBeUndefined()
    const path = `$:/plugins/${manifest.id}/content-modules.js`
    expect(manifest.contentModules).toBe(path)
    const content = store.getResource(path)?.content
    expect(content?.mimeType).toBe('application/javascript')
    expect(content?.data, `${path} 不应复制宿主本地化依赖`).not.toContain('i18next')
  }
  expect(
    store
      .listBundles()
      .some(
        ({ bundleType, moduleAliases }) => bundleType === 'dependency' && Object.hasOwn(moduleAliases ?? {}, 'i18next')
      ),
    '主线程仍保留本地化依赖'
  ).toBe(true)
  expect(store.listResources().some(({ id }) => /\/(?:mdx|jsx|css)-handler\.js$/.test(id))).toBe(false)
  const vendorChunks = (specifier: string) => {
    const dependency = catalog.resolve(specifier)
    expect(dependency?.id).toMatch(/^\$:\/dependencies\//)
    return new Set(
      [...iterateModuleRequests(dependency!.content.data)]
        .map(({ specifier }) => specifier)
        .filter((id) => id.startsWith(dependencyChunkPrefix))
    )
  }
  expect(
    [...vendorChunks('@mdx-js/mdx')].some((id) => vendorChunks('remark-gfm').has(id)),
    '两个 Worker 依赖共享公共实现，块只在依赖目录中发布一次'
  ).toBe(true)
  const checked: string[] = []
  const loader = new RuntimeModuleLoader(catalog, {
    runtimeCompiler: {
      transform(source, options) {
        const compiled = compiler.transform(source, options)
        // 校验 Loader 真正使用的函数包装语法，不执行模块的 DOM 和全局副作用。
        new Function(
          'module',
          'exports',
          'require',
          '__filename',
          '__dirname',
          '__liteWikiImport',
          '__liteWikiMeta',
          compiled
        )
        checked.push(options.filePath)
        return ''
      }
    }
  })
  try {
    await testBuiltApplication(dom, compilerRecord!.content.data, [...dependencies, uiId])
    for (const record of loader.catalog.list()) {
      if (['application/javascript', 'text/typescript', 'text/tsx', 'text/jsx'].includes(record.content.mimeType)) {
        await loader.import(record.id)
      }
    }
    expect(checked).toContain('$:/plugins/@lite-wiki/wiki-ui/ui/catalog.js')
    expect(checked).toContain(`$:/plugins/${cssPluginId}/index.js`)
    expect(checked).toContain('$:/plugins/@lite-wiki/wiki-ui/ui/wiki-ui.js')
    expect(checked.length > 50).toBeTruthy()
    await testBuiltPreviewWorker(store, 'http:')
    await testBuiltPreviewWorker(store, 'file:')
  } finally {
    await loader.close()
    dom.window.close()
  }
}, 180_000)

async function testBuiltApplication(dom: JSDOM, compilerSource: string, pluginIds: readonly string[]): Promise<void> {
  const { document } = dom.window
  Object.assign(dom.window, { structuredClone, TextDecoder, TextEncoder })
  installAdoptedStyleSheetsStub(document)
  const context = dom.getInternalVMContext()
  // jsdom 不执行 module 脚本，也不能 import 编译器的 Blob URL；在同一 realm 预载产物自带的编译器。
  vm.runInContext(compilerSource, context, { filename: runtimeCompilerResourceId })
  const bootstrap = document.querySelector('script[data-lite-wiki="bootstrap"]')!.textContent
  const runtime = Reflect.get(dom.window, Symbol.for(runtimeGlobalSymbolDescription)) as RuntimeApi
  const state = () => runtime.getSharedSingletons().get(applicationStateKey)
  try {
    await (vm.runInContext(`(async () => {\n${bootstrap}\n})()`, context) as Promise<void>)
    const error = document.querySelector('[data-lite-wiki-bootstrap-error]')
    expect(error, error?.textContent ?? 'Boot 启动成功').toBe(null)
    expect(state()?.current?.host.listStates()).toEqual(pluginIds.map((id) => ({ id, state: 'active' })))
    expect(document.querySelector('[data-wiki-ui]')?.className).toMatch(/^lw_/)
    expect(document.adoptedStyleSheets.length, '静态导入的 CSS Modules 随主界面加载').toBeGreaterThan(1)
  } finally {
    await state()?.current?.stop()
  }
  expect(document.querySelector('[data-wiki-ui]')).toBe(null)
  expect(document.adoptedStyleSheets).toHaveLength(0)
}

/** 在独立 realm 中执行真实 Worker 和 bootstrap，避免主进程的编译器掩盖初始化问题。 */
async function testBuiltPreviewWorker(store: ResourceStore, protocol: 'http:' | 'file:'): Promise<void> {
  const sources = new Map<string, string>()
  const originalDescriptors = new Map(
    ['Blob', 'Worker', 'location'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)])
  )
  const originalCreateObjectUrl = URL.createObjectURL
  const originalRevokeObjectUrl = URL.revokeObjectURL
  const importedScripts: string[] = []
  let workerContext: vm.Context | undefined

  class TestBlob {
    readonly source: string

    constructor(parts: BlobPart[]) {
      this.source = parts.map(String).join('')
    }
  }

  class TestWorker extends EventTarget {
    #onMessage?: (event: { data: PreviewWorkerRequest }) => void
    #terminated = false

    constructor(url: string) {
      super()
      const context = vm.createContext({
        console,
        setTimeout,
        clearTimeout,
        TextEncoder,
        TextDecoder,
        AbortController,
        AbortSignal,
        Event,
        EventTarget,
        MessageEvent,
        queueMicrotask,
        structuredClone,
        URL,
        addEventListener: (type: string, listener: (event: { data: PreviewWorkerRequest }) => void) => {
          if (type === 'message') this.#onMessage = listener
        },
        postMessage: (message: PreviewWorkerResponse) => {
          if (!this.#terminated) this.dispatchEvent(new MessageEvent('message', { data: structuredClone(message) }))
        },
        importScripts: (...urls: string[]) => {
          for (const url of urls) {
            importedScripts.push(url)
            vm.runInContext(sources.get(url)!, context, { filename: url })
          }
        }
      })
      workerContext = context
      vm.runInContext(sources.get(url)!, context, { filename: url })
    }

    postMessage(message: PreviewWorkerRequest): void {
      if (message.type === 'initialize') {
        const aliases = message.moduleAliases ?? {}
        expect(Object.keys(aliases)).toEqual(
          expect.arrayContaining(['@mdx-js/mdx', 'remark-gfm', '@lite-wiki/core/content-modules'])
        )
        for (const browserModule of ['react', 'react-dom/client', 'i18next', '@lite-wiki/core']) {
          expect(Object.hasOwn(aliases, browserModule), browserModule).toBe(false)
        }
        expect(message.records.some(({ id }) => id.startsWith(dependencyChunkPrefix))).toBe(true)
      }
      this.#onMessage?.({ data: structuredClone(message) })
    }

    terminate(): void {
      this.#terminated = true
    }
  }

  Object.defineProperty(globalThis, 'Blob', { configurable: true, value: TestBlob })
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: TestWorker })
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { protocol } })
  URL.createObjectURL = (blob: Blob) => {
    const url = `blob:built-preview-${sources.size}`
    sources.set(url, (blob as unknown as TestBlob).source)
    return url
  }
  URL.revokeObjectURL = (url) => {
    sources.delete(url)
  }
  const controller = new AbortController()
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    const engine = createPreviewEngine(store, { signal: controller.signal })
    const plainText = " # 文本\r\n  <b>不解析</b>\nimport Missing from 'not-a-dependency'\n"
    const entry = fixtureDocument(
      'worker-entry',
      'Worker 测试',
      [
        `import Button from '$:/components/ui/Button.tsx'`,
        `import RuntimeNotes from '运行时说明' with { resolver: 'documents' }`,
        `import plainText from '纯文本' with { resolver: 'documents' }`,
        '',
        '# Worker 测试',
        '',
        '&copy; &euro; &NotEqualTilde;',
        '',
        '<Button />',
        '',
        '<RuntimeNotes />',
        '',
        '{plainText}',
        '',
        '| 项目 | 状态 |',
        '| --- | --- |',
        '| MDX | 正常 |'
      ].join('\n')
    )
    const notes = fixtureDocument('notes', '运行时说明', '# 运行时说明\n\n[返回首页](Worker 测试)', 'text/markdown')
    const plain = fixtureDocument('plain', '纯文本', plainText, 'text/plain')
    const button = fixtureComponent(
      'ui/Button.tsx',
      "import classes from './Button.module.css'\nexport default function Button() { return <button className={classes.root}>Worker</button> }"
    )
    const style = fixtureStyle('ui/Button.module.css', '.root { color: red; }')
    const wiki = fixtureWiki({ documents: [entry, notes, plain], userComponents: [button], userStyles: [style] })
    const request: PreviewRequest = {
      entry: { id: wikiContentModuleId(entry), provider: wikiContentModuleProviderId },
      snapshots: { [wikiContentModuleProviderId]: wiki },
      hostModules: ['react', 'react/jsx-runtime', '@lite-wiki/mdx/components']
    }
    const result = await Promise.race([
      engine.compile(request),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`${protocol} Preview Worker 编译超时。`)), 5000)
      })
    ])
    const current = result.modules[result.current]
    expect(current.source).toMatch(/react\/jsx-runtime/)
    expect(current.source).toMatch(/table/)
    expect(current.source).toContain('© € ≂̸')
    expect(Object.hasOwn(workerContext!, 'document')).toBe(false)
    expect(current.dependencies).toStrictEqual([button, notes, plain].map(wikiContentModuleId))
    expect(current.source).not.toContain('resolver:')
    expect(result.modules[wikiContentModuleId(button)].source).toMatch(/react\/jsx-runtime/)
    expect(result.modules[wikiContentModuleId(notes)].source).toMatch(/react\/jsx-runtime/)
    expect(result.modules[wikiContentModuleId(plain)]).toMatchObject({
      dependencies: [],
      source: `export default ${JSON.stringify(plainText)};`
    })
    expect(result.modules[wikiContentModuleId(style)].source).toContain('.root { color: red; }')
    const cached = await engine.compile(request)
    expect(cached.cache.hits).toBe(5)

    // 组件的配置模块可单独引入用户组件和样式；读取的是未保存的同一份快照。
    const panel = fixtureComponent(
      'ui/Panel.tsx',
      'export default function Panel({ children }) { return <section>{children}</section> }'
    )
    const editedButton = { ...button, source: button.source.replace('Worker', 'Draft') }
    const draft = await engine.compile({
      ...request,
      entry: { id: wikiContentModuleId(panel), provider: wikiContentModuleProviderId },
      snapshots: {
        [wikiContentModuleProviderId]: fixtureWiki({ userComponents: [panel, editedButton], userStyles: [style] })
      },
      previewSource: "import Button from './Button.tsx'; export default { props: { children: <Button /> } }"
    })
    expect(draft.previewSource).toContain(wikiContentModuleId(button))
    expect(draft.modules[wikiContentModuleId(button)].source).toContain('Draft')
    expect(draft.modules[wikiContentModuleId(style)]).toBeDefined()
    // bootstrap 只剩 core 编译器；内容编译 handler 经初始化 records 走模块目录加载。
    expect(importedScripts.length).toBe(protocol === 'http:' ? 1 : 0)
  } finally {
    if (timeout) clearTimeout(timeout)
    controller.abort()
    URL.createObjectURL = originalCreateObjectUrl
    URL.revokeObjectURL = originalRevokeObjectUrl
    for (const [name, descriptor] of originalDescriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
}
