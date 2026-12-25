import { createContentCompiler } from '@lite-wiki/content-compiler'
import { dependencyChunkPrefix, isPluginResourceBundle, ResourceStore } from '@lite-wiki/core'
import {
  createRecordCatalogFrom,
  iterateRuntimeModuleRequests,
  precompiledModuleMimeType,
  type RuntimeApi,
  runtimeCompilerResourceId,
  runtimeGlobalSymbolDescription,
  RuntimeModuleLoader
} from '@lite-wiki/runtime'
import { documentsBundleId, wikiContentModuleId, wikiContentModuleProviderId } from '@lite-wiki/wiki-domain/helpers'
import { JSDOM } from 'jsdom'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import { expect, test, vi } from 'vitest'
import { applicationStateKey } from '../packages/core/src/application/update.ts'
import { buildLiteWiki } from './lib/build-lite-wiki.ts'
import { inspectBuiltArtifact, withBuiltArtifact } from './lib/built-artifact.ts'
import { createContentWorkerHarness } from './lib/content-worker-harness.ts'
import {
  installAdoptedStyleSheetsStub,
  installAttributeStyleMapStub,
  installDialogStub,
  installPopoverStub
} from './lib/dom-stubs.ts'
import { resolveFirstPartyPlugin } from './lib/first-party-plugin-catalog.ts'
import { fixtureComponent, fixtureDocument, fixtureStyle, fixtureWiki } from './lib/wiki-preview-fixtures.ts'

const logoId = '$:/core/logo.svg'
const faviconSelector = 'head > link[rel="icon"][type="image/svg+xml"]'

test.each(['minimal-ui', 'tiddlywiki-ui'])(
  '实际 %s 无需执行 Runtime Compiler，也不交付内容编译器或 Worker',
  async (name) => {
    await withBuiltArtifact(`runtime-${name}`, { pluginPackages: [resolveFirstPartyPlugin(name)] }, async (html) => {
      const { aliases, bootstrap, bytes, plugins, store } = inspectBuiltArtifact(html)
      expect(aliases.has('@lite-wiki/worker-executor')).toBe(false)
      expect(bytes.workerExecutor).toBe(0)
      expect(bytes.contentCompiler).toBe(0)
      if (name === 'tiddlywiki-ui') {
        const provider = plugins.find(({ id }) => id === '@lite-wiki/wiki-domain')?.contentModules
        expect(provider).toBeDefined()
        expect(store.getResource(provider!)?.content.mimeType).toBe(precompiledModuleMimeType)
        expect(aliases.get('@lite-wiki/core/content-modules')).toBe('$:/core/content-modules.js')
      }
      const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'file:///minimal.html' })
      const { window } = dom
      let workers = 0
      Object.defineProperty(window, 'Worker', {
        value: class {
          constructor() {
            workers++
          }
        }
      })
      try {
        const logo = store.getBundle('$:/core')?.entries.find(({ id }) => id === logoId)
        expect(logo?.content.mimeType).toBe('image/svg+xml')
        expect(window.document.querySelector(faviconSelector)).toBeNull()
        Object.assign(window, { structuredClone })
        installAttributeStyleMapStub(window.document)
        const context = dom.getInternalVMContext()
        // 让任何对编译器的求值直接报错，不能只断言有预编译标记。
        store.writeResource(runtimeCompilerResourceId, {
          fields: {},
          content: { mimeType: 'application/javascript', data: 'throw new Error("Unexpected compiler load")' }
        })
        window.document.querySelector('script[data-lite-wiki="store"]')!.textContent = JSON.stringify(
          store.exportItems()
        )
        await vm.runInContext(`(async () => {\n${bootstrap}\n})()`, context)
        const error = window.document.querySelector('[data-lite-wiki-bootstrap-error]')
        expect(error, error?.textContent ?? 'Boot 启动成功').toBeNull()
        expect(window.document.querySelector(faviconSelector)?.getAttribute('href')).toBe(
          `data:image/svg+xml,${encodeURIComponent(logo!.content.data)}`
        )
        const body = window.document.body
        if (name === 'minimal-ui') expect(body.textContent).toContain('@lite-wiki/minimal-ui')
        else expect(body.textContent).toContain(store.getBundle(documentsBundleId)!.entries[0].fields.title)
        expect(workers).toBe(0)
      } finally {
        window.close()
      }
    })
  }
)

test('实际 HTML 的插件激活、预编译函数体与内容 Worker', async () => {
  const reactPluginId = '@lite-wiki/react'
  const uiId = '@lite-wiki/wiki-ui'
  const cssPluginId = '@lite-wiki/css-modules'
  const alternateUIId = '@lite-wiki/minimal-ui'
  const pluginPackages = [uiId, alternateUIId, '@lite-wiki/worker-executor'].map(resolveFirstPartyPlugin)
  const outputFile = await buildLiteWiki({ outputFileName: `runtime-wiki-${randomUUID()}.html`, pluginPackages })
  try {
    const originalHtml = await fs.readFile(outputFile, 'utf8')
    const dom = new JSDOM(originalHtml, {
      runScripts: 'outside-only',
      pretendToBeVisual: true,
      url: 'file:///lite-wiki.html'
    })
    const snapshot = dom.window.document.querySelector('script[data-lite-wiki="store"]')?.textContent
    expect(snapshot).toBeTruthy()
    const store = ResourceStore.fromSnapshot(JSON.parse(snapshot!))
    expect(store.getResource('$:/core/application.json')).toBeNull()
    const pluginBundles = store.listBundles().filter(isPluginResourceBundle)
    const dependencies = [
      '@lite-wiki/content-compiler',
      cssPluginId,
      '@lite-wiki/mdx',
      '@lite-wiki/worker-executor',
      reactPluginId,
      '@lite-wiki/wiki-domain'
    ]
    expect(pluginBundles.map(({ manifest }) => manifest.id).sort()).toStrictEqual(
      [...dependencies, uiId, alternateUIId].sort()
    )
    expect(
      pluginBundles.every(({ enabled }) => enabled),
      '构建会启用选中主界面的所有插件依赖'
    ).toBe(true)
    expect(pluginBundles.find(({ manifest }) => manifest.id === uiId)?.manifest).toMatchObject({
      pluginDependencies: dependencies.filter((id) => id !== '@lite-wiki/worker-executor')
    })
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
    expect(store.getResource(runtimeCompilerResourceId)?.content.mimeType).toBe('application/javascript')
    const catalog = createRecordCatalogFrom(store.listResources(), store.listBundles())
    expect(catalog.resolve(`${uiId}/link`)?.id).toBe(`$:/plugins/${uiId}/ui/link.js`)
    expect(catalog.resolve('@lite-wiki/core/logo.svg')).toMatchObject({
      id: logoId,
      content: { mimeType: 'image/svg+xml', data: expect.stringContaining('<svg') }
    })
    expect(store.getResource(`$:/plugins/${uiId}/ui/logo.svg`)).toBeNull()
    const reactBundle = pluginBundles.find(({ manifest }) => manifest.id === reactPluginId)
    expect(reactBundle?.entries.every((entry) => entry.id.startsWith('$:/plugins/@lite-wiki/react/'))).toBeTruthy()
    expect(reactBundle?.moduleAliases?.['@lite-wiki/react/hooks']).toBe('$:/plugins/@lite-wiki/react/hooks.js')
    for (const { manifest } of pluginBundles) {
      if (manifest.id === cssPluginId) {
        expect(manifest.activate).toBe(`$:/plugins/${cssPluginId}/lifecycle.js`)
      } else {
        expect(manifest).not.toHaveProperty('activate')
        expect(store.getResource(`$:/plugins/${manifest.id}/lifecycle.js`)).toBeNull()
      }
      if (manifest.id === uiId || manifest.id === alternateUIId) {
        const entry = manifest.id === uiId ? 'ui/index.js' : 'ui.js'
        expect(manifest.ui).toBe(`$:/plugins/${manifest.id}/${entry}`)
        expect(store.getResource(manifest.ui!)?.content.mimeType).toBe(precompiledModuleMimeType)
        expect(manifest.contentModules).toBeUndefined()
        continue
      }
      expect(manifest.ui).toBeUndefined()
      if (manifest.id === '@lite-wiki/content-compiler') {
        expect(manifest.optionalPluginDependencies).toEqual(['@lite-wiki/worker-executor'])
        expect(manifest.worker).toBeUndefined()
        expect(manifest.contentModules).toBeUndefined()
        continue
      }
      if (manifest.id === '@lite-wiki/worker-executor') {
        expect(manifest).toMatchObject({
          worker: {
            entry: '$:/plugins/@lite-wiki/worker-executor/worker.js',
            modules: []
          }
        })
        expect(manifest.contentModules).toBeUndefined()
        continue
      }
      const path = `$:/plugins/${manifest.id}/content-modules.js`
      expect(manifest.contentModules).toBe(path)
      const content = store.getResource(path)?.content
      expect(content?.mimeType).toBe(precompiledModuleMimeType)
      expect(content?.data, `${path} 不应复制宿主本地化依赖`).not.toContain('i18next')
    }
    expect(
      store
        .listBundles()
        .some(
          ({ bundleType, moduleAliases }) =>
            bundleType === 'dependency' && Object.hasOwn(moduleAliases ?? {}, 'i18next')
        ),
      '主线程仍保留本地化依赖'
    ).toBe(true)
    expect(store.listResources().some(({ id }) => /\/(?:mdx|jsx|css)-handler\.js$/.test(id))).toBe(false)
    const vendorChunks = (specifier: string) => {
      const dependency = catalog.resolve(specifier)
      expect(dependency?.id).toMatch(/^\$:\/dependencies\//)
      return new Set(
        [...iterateRuntimeModuleRequests(dependency!)]
          .map(({ specifier }) => specifier)
          .filter((id) => id.startsWith(dependencyChunkPrefix))
      )
    }
    expect(
      [...vendorChunks('@mdx-js/mdx')].some((id) => vendorChunks('remark-gfm').has(id)),
      '两个 Worker 依赖共享公共实现，块只在依赖目录中发布一次'
    ).toBe(true)
    try {
      await testBuiltApplication(dom, [...dependencies, uiId].sort(), uiId, alternateUIId)
      expect(await fs.readFile(outputFile, 'utf8'), '选择和导出不能修改原 HTML').toBe(originalHtml)
      const checked: string[] = []
      for (const record of catalog.list()) {
        if (record.content.mimeType !== precompiledModuleMimeType) continue
        // 直接校验交付的函数体，不转译，也不执行各入口的副作用。
        new Function(
          'module',
          'exports',
          'require',
          '__filename',
          '__dirname',
          '__liteWikiImport',
          '__liteWikiMeta',
          record.content.data
        )
        checked.push(record.id)
      }
      expect(checked).toContain('$:/plugins/@lite-wiki/wiki-ui/ui/catalog.js')
      expect(checked).toContain(`$:/plugins/${cssPluginId}/lifecycle.js`)
      expect(checked).toContain('$:/plugins/@lite-wiki/wiki-ui/ui/wiki-ui.js')
      expect(checked.length > 50).toBeTruthy()
      await testBuiltContentWorker(store, 'http:')
      await testBuiltContentWorker(store, 'file:')
    } finally {
      dom.window.close()
    }
  } finally {
    await fs.rm(outputFile, { force: true })
  }
}, 180_000)

function prepareWikiDom(dom: JSDOM, onHtmlDownload?: (blob: Blob) => void) {
  const { window } = dom
  const { document } = window
  Object.assign(window, { Blob, structuredClone, TextDecoder, TextEncoder })
  installAdoptedStyleSheetsStub(document)
  installAttributeStyleMapStub(document)
  installDialogStub(document)
  // Runtime 也会为样式等资源创建 Blob URL；这里只记录导出的 HTML。
  window.URL.createObjectURL = (blob: Blob) => {
    if (blob.type === 'text/html') onHtmlDownload?.(blob)
    return 'blob:lite-wiki-ui-choice-test'
  }
  window.URL.revokeObjectURL = () => {}
  window.HTMLAnchorElement.prototype.click = () => {}
  return installPopoverStub(document)
}

async function testBuiltApplication(dom: JSDOM, pluginIds: readonly string[], uiId: string, alternateUIId: string) {
  const { document } = dom.window
  expect(document.querySelector(faviconSelector)).toBeNull()
  let savedHtml: Promise<string> | undefined
  const shownPopovers = prepareWikiDom(dom, (blob) => {
    savedHtml = blob.text()
  })
  const context = dom.getInternalVMContext()
  const bootstrap = document.querySelector('script[data-lite-wiki="bootstrap"]')!.textContent
  const state = (target = dom) =>
    (Reflect.get(target.window, Symbol.for(runtimeGlobalSymbolDescription)) as RuntimeApi | undefined)
      ?.getSharedSingletons()
      .get(applicationStateKey)
  const choiceTag = 'lw-ui-choice'
  const saveTag = 'lw-ui-choice-save'
  const starting = vm.runInContext(`(async () => {\n${bootstrap}\n})()`, context) as Promise<void>
  try {
    const chooser = await vi.waitFor(
      () => {
        const element = document.querySelector(choiceTag)
        expect(element?.shadowRoot?.querySelector('dialog')?.open).toBe(true)
        return element!
      },
      { timeout: 5000 }
    )
    expect(chooser).toBeInstanceOf(dom.window.customElements.get(choiceTag)!)
    const choiceShadow = chooser.shadowRoot!
    expect(state()?.current, '先选择，再激活插件').toBeUndefined()
    expect(document.querySelector('[data-wiki-ui]')).toBeNull()
    expect([...choiceShadow.querySelectorAll('button')].map(({ value }) => value)).toEqual([alternateUIId, uiId])
    const choiceButton = choiceShadow.querySelector<HTMLButtonElement>(`button[value="${uiId}"]`)!
    const title = choiceShadow.querySelector('h1')!
    const choiceHint = choiceShadow.querySelector('p')!
    expect(title.textContent).toBe('选择要启用的主界面')
    expect(choiceHint.textContent).toContain('保存 HTML 才能保留此次选择')
    document.documentElement.lang = 'en'
    await vi.waitFor(() => {
      expect(title.textContent).toBe('Choose a main interface')
      expect(choiceHint.textContent).toContain('Save the HTML to keep your choice')
    })
    expect(document.querySelector(choiceTag)).toBe(chooser)
    expect(choiceShadow.querySelector(`button[value="${uiId}"]`)).toBe(choiceButton)
    choiceButton.click()
    await starting
    const error = document.querySelector('[data-lite-wiki-bootstrap-error]')
    expect(error, error?.textContent ?? 'Boot 启动成功').toBe(null)
    expect(document.querySelector(choiceTag)).toBeNull()
    expect(state()?.current?.host.lifecycle.listStates()).toEqual(pluginIds.map((id) => ({ id, state: 'active' })))
    expect(document.querySelector('[data-wiki-ui]')?.className).toMatch(/^lw_/)
    const favicon = document.querySelector(faviconSelector)?.getAttribute('href')
    expect(favicon).toMatch(/^data:image\/svg\+xml,/)
    await vi.waitFor(() => {
      expect(document.querySelector('[data-wiki-ui] aside > header a img')?.getAttribute('src')).toBe(favicon)
    })
    expect(document.querySelectorAll(faviconSelector)).toHaveLength(1)
    expect(document.adoptedStyleSheets.length, '静态导入的 CSS Modules 随主界面加载').toBeGreaterThan(1)
    expect(savedHtml, '选择不会自动下载 HTML').toBeUndefined()
    const saveNotice = document.querySelector(saveTag)!
    expect(saveNotice).toBeInstanceOf(dom.window.customElements.get(saveTag)!)
    const saveShadow = saveNotice.shadowRoot!
    const popover = saveShadow.querySelector('aside')!
    expect(popover.getAttribute('popover')).toBe('manual')
    expect(shownPopovers.has(popover)).toBe(true)
    const saveButton = saveShadow.querySelector<HTMLButtonElement>('#save')!
    const closeButton = saveShadow.querySelector<HTMLButtonElement>('#close')!
    const saveHint = saveShadow.querySelector('[role="status"]')!
    expect(saveButton.textContent).toBe('Save HTML')
    expect(closeButton.textContent).toBe('×')
    expect(closeButton.getAttribute('aria-label')).toBe('Close')
    expect(saveHint.textContent).toBe('Save the HTML to keep your interface choice.')
    document.documentElement.lang = 'zh-CN'
    await vi.waitFor(() => {
      expect(saveButton.textContent).toBe('保存 HTML')
      expect(closeButton.getAttribute('aria-label')).toBe('关闭')
      expect(saveHint.textContent).toBe('保存 HTML 以保留此次主界面选择。')
    })
    expect(title.textContent, '选择结束后解除语言订阅').toBe('Choose a main interface')
    expect(document.querySelector(saveTag)).toBe(saveNotice)
    expect(saveShadow.querySelector('#save')).toBe(saveButton)
    expect(closeButton.textContent).toBe('×')
    saveButton.click()
    await vi.waitFor(() => expect(savedHtml, '导出完成后开始下载').toBeDefined())
    const downloaded = await savedHtml!
    expect(downloaded).not.toContain(favicon!)
    expect(document.querySelector(faviconSelector)?.getAttribute('href')).toBe(favicon)
    const saved = new JSDOM(downloaded, {
      runScripts: 'outside-only',
      pretendToBeVisual: true,
      url: 'file:///lite-wiki-exported.html'
    })
    try {
      const savedDocument = saved.window.document
      expect(savedDocument.querySelector(faviconSelector)).toBeNull()
      const snapshot = savedDocument.querySelector('script[data-lite-wiki="store"]')!.textContent
      const savedStore = ResourceStore.fromSnapshot(JSON.parse(snapshot))
      expect(savedStore.getResourceVersions(logoId)).toHaveLength(1)
      const plugins = savedStore.listBundles().filter(isPluginResourceBundle)
      expect(plugins.find(({ manifest }) => manifest.id === alternateUIId)).toMatchObject({
        enabled: false,
        readonly: true
      })
      expect(
        plugins.filter(({ enabled, manifest }) => enabled && manifest.ui).map(({ manifest }) => manifest.id)
      ).toEqual([uiId])
      expect(savedDocument.querySelector(`${choiceTag}, ${saveTag}`)).toBeNull()

      prepareWikiDom(saved)
      const savedBootstrap = savedDocument.querySelector('script[data-lite-wiki="bootstrap"]')!.textContent
      await vm.runInContext(`(async () => {\n${savedBootstrap}\n})()`, saved.getInternalVMContext())
      expect(savedDocument.querySelector('[data-lite-wiki-bootstrap-error]')).toBeNull()
      expect(savedDocument.querySelector(faviconSelector)?.getAttribute('href')).toBe(favicon)
    } finally {
      const reopened = state(saved)
      reopened?.hotUpdateController?.abort()
      try {
        await reopened?.current?.stop()
      } finally {
        saved.window.close()
      }
    }
    expect(document.querySelector(saveTag)).toBeNull()
  } finally {
    state()?.hotUpdateController?.abort()
    await starting
    await state()?.current?.stop()
  }
  expect(document.querySelector('[data-wiki-ui]')).toBe(null)
  expect(document.adoptedStyleSheets).toHaveLength(0)
}

/** 在独立 realm 中执行真实 Worker 和 bootstrap，避免主进程的编译器掩盖初始化问题。 */
async function testBuiltContentWorker(store: ResourceStore, protocol: 'http:' | 'file:') {
  const mdx = store.getBundle('$:/plugins/@lite-wiki/mdx')
  if (!mdx || !isPluginResourceBundle(mdx)) throw new Error('Missing MDX plugin bundle.')
  const { contentModules: mdxProvider } = mdx.manifest
  const originalDescriptors = new Map(
    ['Blob', 'Worker', 'location'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)])
  )
  const originalCreateObjectUrl = URL.createObjectURL
  const originalRevokeObjectUrl = URL.revokeObjectURL
  let mdxEnabled = true
  const harness = createContentWorkerHarness(globalThis, (message) => {
    if (message.type === 'initialize') {
      const aliases = message.moduleAliases ?? {}
      expect(Object.keys(aliases)).toEqual(
        expect.arrayContaining([
          '@lite-wiki/core/content-modules',
          ...(mdxEnabled ? ['@mdx-js/mdx', 'remark-gfm'] : [])
        ])
      )
      expect(message.records.some(({ id }) => id === mdxProvider)).toBe(mdxEnabled)
      for (const browserModule of ['react', 'react-dom/client', 'i18next', '@lite-wiki/core']) {
        expect(Object.hasOwn(aliases, browserModule), browserModule).toBe(false)
      }
      expect(message.records.some(({ id }) => id.startsWith(dependencyChunkPrefix))).toBe(true)
    }
  })
  Object.defineProperty(globalThis, 'Blob', { configurable: true, value: harness.Blob })
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: harness.Worker })
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { protocol } })
  URL.createObjectURL = harness.createObjectURL
  URL.revokeObjectURL = harness.revokeObjectURL
  const controller = new AbortController()
  const loader = new RuntimeModuleLoader(createRecordCatalogFrom(store.listResources(), store.listBundles()))
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    const engine = createContentCompiler(
      {
        resourceStore: store,
        moduleLoader: loader
      },
      { signal: controller.signal }
    )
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
    const request = {
      entry: { id: wikiContentModuleId(entry), provider: wikiContentModuleProviderId },
      snapshots: { [wikiContentModuleProviderId]: wiki },
      hostModules: ['react', 'react/jsx-runtime', '@lite-wiki/mdx/components']
    }
    const result = await Promise.race([
      engine.compile(request),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`${protocol} Content Worker 编译超时。`)), 5000)
      })
    ])
    const current = result.modules[result.current]
    expect(current.source).toMatch(/react\/jsx-runtime/)
    expect(current.source).toMatch(/table/)
    expect(current.source).toContain('© € ≂̸')
    expect(Object.hasOwn(harness.contexts[0], 'document')).toBe(false)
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
    expect(harness.importedScripts.length).toBe(protocol === 'http:' ? 1 : 0)

    // 测试目录变化，不改变实际 Wiki UI 对 MDX 的硬依赖约束。
    const disabledCompilerStore = new ResourceStore(
      store.exportItems().map((item) => (item.id === mdx.id ? { ...mdx, enabled: false } : item))
    )
    mdxEnabled = false
    const disabledEngine = createContentCompiler(
      { resourceStore: disabledCompilerStore, moduleLoader: loader },
      { signal: controller.signal }
    )
    await expect(disabledEngine.compile(request)).rejects.toThrow(/No content compiler.*text\/mdx/)
    expect(harness.contexts).toHaveLength(2)
    const afterDisable = await engine.compile(request)
    expect(afterDisable.modules[afterDisable.current].source).toBe(current.source)
  } finally {
    if (timeout) clearTimeout(timeout)
    controller.abort()
    URL.createObjectURL = originalCreateObjectUrl
    URL.revokeObjectURL = originalRevokeObjectUrl
    for (const [name, descriptor] of originalDescriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
    await loader.close()
  }
}
