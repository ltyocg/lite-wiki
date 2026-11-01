import {
  adoptStyleSheet,
  assertPluginHtmlDefinition,
  createApplicationHtmlDocument,
  definePluginHtml,
  ensureHtmlStoreScript,
  findHtmlStoreScript,
  HtmlResourceStorePersistence,
  PluginHost,
  type PluginHtmlDefinition,
  type PluginHtmlRenderer,
  pruneHtmlRuntimeNodes,
  removeAdoptedStyleSheet,
  ResourceStore,
  serializeApplicationHtmlDocument,
  type StoreItem,
  syncApplicationHtmlDocument,
  syncPluginHtmlNodes
} from '@lite-wiki/core'
import loadingModule from '@lite-wiki/loading'
import { JSDOM } from 'jsdom'
import assert from 'node:assert/strict'
import loadingHtml from '../plugins/loading/src/html.ts'
import noscriptHtml from '../plugins/noscript/src/html.ts'
import { buildHtml } from './lib/html.ts'
import { packageManifest } from './lib/plugin-fixtures.ts'
import { resolveFirstPartyPluginDefinitions } from './lib/plugin-selection.ts'

const loadingPlugin: PluginHtmlDefinition = { id: packageManifest('loading').id, html: loadingHtml }
const noscriptPlugin: PluginHtmlDefinition = { id: packageManifest('noscript').id, html: noscriptHtml }

const specialId = `文档 & <标签> "双引号" '单引号' </noscript><script>bad()</script>`
const items: readonly StoreItem[] = Object.freeze([
  {
    id: specialId,
    content: { mimeType: 'text/plain', data: '正文 </ScRiPt><p id="injected">文本</p> <!-- <script> & \\u003C' },
    fields: {}
  },
  {
    id: '$:/core',
    bundleType: 'core',
    entries: [{ id: '$:/core/inner.js', content: { mimeType: 'application/javascript', data: '' }, fields: {} }]
  }
])
const title = `标题 <测试> & "双引号" '单引号'`
const bootstrap = 'console.log("boot")'
const summaryPlugin: PluginHtmlDefinition = {
  id: '@example/summary',
  html(items) {
    const section = globalThis.document.createElement('section')
    if (items.length > 2) section.setAttribute('title', '存在新增资源')
    const summary = globalThis.document.createElement('p')
    summary.textContent = `${items.length} items`
    section.append(summary)
    const footer = globalThis.document.createElement('footer')
    footer.textContent = '离线副本'
    return [section, footer]
  }
}

// 渲染器通过全局 document 创建节点；测试提供一个独立的渲染文档，同步时由 Core 收养进目标文档。
const rendererDom = new JSDOM()
const rendererDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
Object.defineProperty(globalThis, 'document', { configurable: true, value: rendererDom.window.document })
try {
  testDomTextSerialization()
  testBuildAndReparse()
  testMultiplePluginNodes()
  testHtmlLineBreaks()
  testHtmlSerializationPreservesContent()
  testDeclarations()
  await testPersistenceAndExport()
  await testLoadingLifecycle()
  testPluginSelection()

  console.log('DOM HTML 构建、插件节点归属、跨文档同步、持久化、导出与重新解析测试通过。')
} finally {
  if (rendererDocumentDescriptor) Object.defineProperty(globalThis, 'document', rendererDocumentDescriptor)
  else Reflect.deleteProperty(globalThis, 'document')
  rendererDom.window.close()
}

function testDomTextSerialization() {
  const dom = new JSDOM()
  const document = dom.window.document
  try {
    const value = '</script><p id=injected>文本</p>'
    const div = document.createElement('div')
    div.textContent = value
    assert.match(div.outerHTML, /&lt;\/script&gt;/)
    const script = ensureHtmlStoreScript(document, 'store')
    script.textContent = JSON.stringify({ value })
    assert.ok(script.outerHTML.includes('</script><p'))
    const unsafe = new JSDOM(dom.serialize())
    try {
      assert.throws(() => JSON.parse(findHtmlStoreScript(unsafe.window.document, 'store')?.textContent ?? ''))
      assert.ok(unsafe.window.document.getElementById('injected'))
    } finally {
      unsafe.window.close()
    }

    syncApplicationHtmlDocument(document, items, [noscriptPlugin])
    const rawJson = JSON.stringify(items)
    assert.equal(findHtmlStoreScript(document, 'store')?.textContent, rawJson)
    assert.deepEqual(
      resourceIds(document),
      items.map(({ id }) => id)
    )
    const serialized = serializeApplicationHtmlDocument(document)
    assert.equal(findHtmlStoreScript(document, 'store')?.textContent, rawJson)
    assert.equal(serialized, serializeApplicationHtmlDocument(document))
    const safe = new JSDOM(serialized)
    try {
      assert.deepEqual(readStore(safe.window.document), items)
      assert.equal(safe.window.document.getElementById('injected'), null)
      assert.deepEqual(
        resourceIds(safe.window.document),
        items.map(({ id }) => id)
      )
    } finally {
      safe.window.close()
    }
  } finally {
    dom.window.close()
  }
}

function testBuildAndReparse() {
  const html = buildHtml(items, bootstrap, [noscriptPlugin, summaryPlugin], title)
  // 禁用脚本和启用 scripting flag 的 HTML parser 对 noscript 的解析不同；两种环境都必须保留 Store。
  for (const runScripts of [undefined, 'outside-only'] as const) {
    const dom = new JSDOM(html, { runScripts })
    const document = dom.window.document
    try {
      assert.equal(document.title, title)
      assert.equal(document.documentElement.lang, 'zh-CN')
      assert.equal(document.documentElement.getAttribute('data-theme'), 'light dark')
      assert.equal(document.querySelector('meta[charset]')?.getAttribute('charset'), 'UTF-8')
      assert.equal(
        document.querySelector('meta[name="viewport"]')?.getAttribute('content'),
        'width=device-width, initial-scale=1.0'
      )
      assert.equal(document.querySelector('script[data-lite-wiki="bootstrap"]')?.textContent, bootstrap)
      assert.deepEqual(readStore(document), items)
      assert.equal(document.querySelectorAll('script').length, 2)
      assert.equal(document.getElementById('injected'), null)
      assert.deepEqual(
        [...document.body.children].map((node) => node.localName),
        ['script', 'script', 'section', 'footer', 'noscript']
      )
      assert.equal(document.querySelector('section > p')?.textContent, '2 items')
      if (runScripts === undefined)
        assert.deepEqual(
          resourceIds(document),
          items.map(({ id }) => id)
        )
      syncApplicationHtmlDocument(document, items, [summaryPlugin, noscriptPlugin])
      assert.deepEqual(
        resourceIds(document),
        items.map(({ id }) => id)
      )
    } finally {
      dom.window.close()
    }
  }
  assert.equal(html, buildHtml(items, bootstrap, [summaryPlugin, noscriptPlugin], title))
  const empty = new JSDOM(buildHtml(items, bootstrap, []))
  try {
    assert.equal(empty.window.document.querySelector('noscript'), null)
    assert.equal(empty.window.document.querySelector('[data-lite-wiki="plugin-html"]'), null)
    assert.deepEqual(readStore(empty.window.document), items)
  } finally {
    empty.window.close()
  }
  const image: PluginHtmlDefinition = {
    id: '@example/image',
    html() {
      const img = globalThis.document.createElement('img')
      img.setAttribute('alt', specialId)
      return [img]
    }
  }
  const imageDom = new JSDOM(buildHtml([], '', [image]))
  try {
    assert.equal(imageDom.window.document.querySelector('img')?.alt, specialId)
  } finally {
    imageDom.window.close()
  }
}

function testMultiplePluginNodes() {
  const multiplePlugin: PluginHtmlDefinition = {
    id: '@example/multiple',
    html(items) {
      const first = globalThis.document.createElement('section')
      first.textContent = `first: ${items.length}`
      const second = globalThis.document.createElement('section')
      second.textContent = `second: ${items.length}`
      return [first, second]
    }
  }
  const otherPlugin: PluginHtmlDefinition = {
    id: '@example/other',
    html() {
      const section = globalThis.document.createElement('section')
      section.textContent = 'other plugin'
      return [section]
    }
  }
  const dom = new JSDOM(buildHtml(items, bootstrap, [otherPlugin, multiplePlugin]))
  const document = dom.window.document
  const selector = 'section[data-lite-wiki-plugin="@example/multiple"]'
  try {
    const readSections = () => [...document.querySelectorAll<HTMLElement>(selector)]
    assert.deepEqual(
      readSections().map((node) => node.textContent),
      ['first: 2', 'second: 2']
    )
    assert.deepEqual(readSections()[0]!.getAttributeNames(), ['data-lite-wiki', 'data-lite-wiki-plugin'])
    assert.equal(document.querySelector('section[data-lite-wiki-plugin="@example/other"]')?.textContent, 'other plugin')

    document.body.append(readSections()[0]!.cloneNode(true))
    syncApplicationHtmlDocument(document, [], [multiplePlugin, otherPlugin])
    assert.deepEqual(
      readSections().map((node) => node.textContent),
      ['first: 0', 'second: 0']
    )
    assert.equal(document.querySelector('section[data-lite-wiki-plugin="@example/other"]')?.textContent, 'other plugin')
  } finally {
    dom.window.close()
  }
}

function testHtmlLineBreaks() {
  const bootScript = 'const text = "><";\n  console.log(text);\n\n// 保留脚本内部的换行和缩进'
  const html = buildHtml([], bootScript, [noscriptPlugin], '换行测试')
  assert.equal(
    html,
    `<!DOCTYPE html>
<html lang="zh-CN" data-theme="light dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>换行测试</title>
</head>
<body>
<script data-lite-wiki="store" type="application/json">[]</script>
<script data-lite-wiki="bootstrap" type="module">${bootScript}</script>
<noscript data-lite-wiki="plugin-html" data-lite-wiki-plugin="@lite-wiki/noscript"><ul></ul></noscript>
</body>
</html>
`
  )
  const dom = new JSDOM(html)
  try {
    const document = dom.window.document
    assert.equal(document.querySelector('script[data-lite-wiki="bootstrap"]')?.textContent, bootScript)
    assert.deepEqual(readStore(document), [])
    assert.equal(serializeApplicationHtmlDocument(document), html)
    const nextItems: StoreItem[] = [
      { id: '文档一', content: { mimeType: 'text/plain', data: '原文\n  保留缩进\n\n末尾' }, fields: {} },
      { id: '文档二', content: { mimeType: 'text/plain', data: '' }, fields: {} }
    ]
    const store = new ResourceStore(nextItems)
    const exported = createApplicationHtmlDocument(store, '换行测试', [noscriptPlugin], document)
    assert.ok(exported.includes('<ul><li>文档一</li><li>文档二</li></ul></noscript>\n</body>\n</html>\n'))
    const reopened = new JSDOM(exported)
    try {
      assert.deepEqual(readStore(reopened.window.document), nextItems)
      assert.equal(
        reopened.window.document.querySelector('script[data-lite-wiki="bootstrap"]')?.textContent,
        bootScript
      )
      assert.deepEqual(resourceIds(reopened.window.document), ['文档一', '文档二'])
    } finally {
      reopened.window.close()
    }
  } finally {
    dom.window.close()
  }
}

function testHtmlSerializationPreservesContent() {
  const dom = new JSDOM()
  const document = dom.window.document
  try {
    syncApplicationHtmlDocument(document, items, [noscriptPlugin])
    const list = document.querySelector('noscript > ul')
    assert.ok(list)
    assert.equal(list.childNodes.length, list.children.length)
    assert.equal(document.body.childNodes.length, document.body.children.length)

    const container = document.createElement('section')
    container.setAttribute('title', `包含 </section> 与 "引号" & 字符`)
    container.append(document.createComment('保留注释 <&>'))
    const mixed = document.createElement('p')
    const strong = document.createElement('strong')
    strong.textContent = '重点'
    mixed.append('前文 ', strong, ' 后文\n  原始缩进')
    const pre = document.createElement('pre')
    const code = document.createElement('code')
    code.textContent = '\n  <tag>\n\n  & 内容\n'
    pre.append(code)
    const textarea = document.createElement('textarea')
    textarea.textContent = '第一行\n  第二行\n\n末尾'
    const inline = document.createElement('div')
    const left = document.createElement('span')
    left.textContent = '左'
    const right = document.createElement('span')
    right.textContent = '右'
    inline.append(left, right)
    const spacedInline = inline.cloneNode(true) as HTMLElement
    spacedInline.insertBefore(document.createTextNode(' '), spacedInline.lastChild)
    const preserveSpace = document.createElement('div')
    preserveSpace.style.whiteSpace = 'pre-wrap'
    preserveSpace.append(document.createElement('div'), document.createElement('div'))
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    text.textContent = 'SVG 原文 & <文本>'
    svg.append(text)
    const textareaWrapper = document.createElement('div')
    textareaWrapper.append(textarea)
    const svgWrapper = document.createElement('div')
    svgWrapper.append(svg)
    container.append(mixed, pre, textareaWrapper, inline, spacedInline, preserveSpace, svgWrapper)
    const metadata = document.createElement('meta')
    metadata.setAttribute('content', '</meta>')
    // 即使 DOM 中错误地附加了子节点，void element 仍须保持原生 outerHTML 的序列化结果。
    metadata.append(document.createElement('div'))
    document.head.append(metadata)
    document.body.append(container)

    const original = document.documentElement.outerHTML
    const serialized = serializeApplicationHtmlDocument(document)
    assert.equal(document.documentElement.outerHTML, original)
    for (const node of [mixed, pre, textarea, inline, spacedInline, preserveSpace, svg, metadata]) {
      assert.ok(serialized.includes(node.outerHTML))
    }
    assert.ok(serialized.includes(`\n${container.outerHTML}\n</body>`))
    const reopened = new JSDOM(serialized)
    try {
      assert.deepEqual(readStore(reopened.window.document), items)
      assert.equal(
        reopened.window.document.querySelector('section')?.getAttribute('title'),
        container.getAttribute('title')
      )
      assert.equal(reopened.window.document.querySelector('p')?.textContent, mixed.textContent)
      assert.equal(reopened.window.document.querySelector('pre')?.textContent, pre.textContent)
      assert.equal(reopened.window.document.querySelector('textarea')?.textContent, textarea.textContent)
      assert.equal(reopened.window.document.querySelector('svg')?.outerHTML, svg.outerHTML)
      assert.equal(serializeApplicationHtmlDocument(reopened.window.document), serialized)
    } finally {
      reopened.window.close()
    }
  } finally {
    dom.window.close()
  }
}

function testDeclarations() {
  assert.throws(() => definePluginHtml(null as unknown as PluginHtmlRenderer), /HTML renderer must be a function/)
  for (const html of [{}, null, 'render', []]) {
    const plugin = { ...summaryPlugin, html } as unknown as PluginHtmlDefinition
    assert.throws(() => assertPluginHtmlDefinition(plugin), /HTML renderer must be a function/)
    assert.throws(() => buildHtml(items, '', [plugin]), /HTML renderer must be a function/)
  }
  assert.throws(() => buildHtml(items, '', [noscriptPlugin, noscriptPlugin]), /Duplicate HTML plugin ID/)
  assert.throws(() => buildHtml(items, '', [{ ...summaryPlugin, id: 'INVALID' }]), /Invalid plugin ID format/)
  // 返回值的合法性由同步时的运行时校验把关：非数组返回值、非元素值和文档结构标签都必须拒绝。
  for (const html of [() => 'html', () => null]) {
    const plugin = { ...summaryPlugin, html } as unknown as PluginHtmlDefinition
    assert.throws(() => buildHtml(items, '', [plugin]), /must return an array of HTMLElements/)
  }
  assert.throws(
    () => buildHtml(items, '', [{ ...summaryPlugin, html: () => [globalThis.document.createElement('body')] }]),
    /must return an array of HTMLElements/
  )
  // 外来文档的节点不再报错：同步时收养进宿主文档。
  const foreignDom = new JSDOM()
  try {
    const foreignElement = foreignDom.window.document.createElement('div')
    foreignElement.textContent = 'foreign document'
    const adopted = new JSDOM(buildHtml(items, '', [{ ...summaryPlugin, html: () => [foreignElement] }]))
    try {
      const adoptedElement = adopted.window.document.querySelector('div[data-lite-wiki="plugin-html"]')
      assert.equal(adoptedElement?.textContent, 'foreign document')
      assert.equal(adoptedElement?.ownerDocument, adopted.window.document)
    } finally {
      adopted.window.close()
    }
  } finally {
    foreignDom.window.close()
  }
}

async function testPersistenceAndExport() {
  const dom = new JSDOM(buildHtml(items, bootstrap, [noscriptPlugin], title), { runScripts: 'outside-only' })
  const document = dom.window.document
  const store = new ResourceStore(items)
  const plugins = [summaryPlugin, noscriptPlugin]
  const persistence = new HtmlResourceStorePersistence(store, plugins, document)
  try {
    persistence.start()
    assert.ok(document.querySelector('noscript'))
    assert.equal(document.querySelectorAll('[data-lite-wiki="plugin-html"]').length, 3)
    store.writeResource('新增文档', { content: { mimeType: 'text/plain', data: '' }, fields: {} })
    store.writeResource('第二个文档', { content: { mimeType: 'text/plain', data: '' }, fields: {} })
    await Promise.resolve()
    assert.ok(document.querySelector('noscript'))
    assert.equal(document.querySelector('section')?.textContent, '4 items')
    assert.equal(document.querySelector('section')?.getAttribute('title'), '存在新增资源')
    assert.deepEqual(
      resourceIds(document),
      store.exportItems().map(({ id }) => id)
    )
    store.deleteResource('第二个文档')
    await Promise.resolve()
    assert.deepEqual(
      resourceIds(document),
      store.exportItems().map(({ id }) => id)
    )

    store.deleteResource('新增文档')
    await Promise.resolve()
    assert.equal(document.querySelector('section')?.getAttribute('title'), null)
    store.writeResource('新增文档', { content: { mimeType: 'text/plain', data: '' }, fields: {} })
    await Promise.resolve()

    document.body.append(document.querySelector('noscript')!.cloneNode(true))
    const stale = document.createElement('div')
    stale.setAttribute('data-lite-wiki', 'plugin-html')
    stale.setAttribute('data-lite-wiki-plugin', '@example/removed')
    document.body.append(stale)
    persistence.flush()
    assert.equal(document.querySelectorAll('[data-lite-wiki="plugin-html"]').length, 3)
    assert.equal(stale.isConnected, false)
    assert.ok(document.querySelector('noscript'))

    const shell = document.createElement('main')
    shell.id = 'runtime-shell'
    document.body.append(shell)
    const currentHtml = document.documentElement.outerHTML
    const exported = createApplicationHtmlDocument(store, title, plugins, document)
    assert.equal(document.documentElement.outerHTML, currentHtml)
    const reopened = new JSDOM(exported)
    try {
      assert.equal(reopened.window.document.title, title)
      assert.deepEqual(readStore(reopened.window.document), store.exportItems())
      assert.deepEqual(
        resourceIds(reopened.window.document),
        store.exportItems().map(({ id }) => id)
      )
      assert.equal(reopened.window.document.getElementById('runtime-shell'), null)
      assert.equal(reopened.window.document.querySelector('section > p')?.textContent, '3 items')
      assert.equal(reopened.window.document.querySelector('script[data-lite-wiki="bootstrap"]')?.textContent, bootstrap)
    } finally {
      reopened.window.close()
    }
    assert.equal(persistence.createHtmlDocument(title), exported)

    const withoutPlugin = new JSDOM(createApplicationHtmlDocument(store, title, [], document))
    try {
      assert.equal(withoutPlugin.window.document.querySelector('[data-lite-wiki="plugin-html"]'), null)
      assert.equal(withoutPlugin.window.document.querySelector('noscript'), null)
      assert.deepEqual(readStore(withoutPlugin.window.document), store.exportItems())
    } finally {
      withoutPlugin.window.close()
    }
    assert.equal(document.querySelectorAll('[data-lite-wiki="plugin-html"]').length, 3)

    const changedTag = new JSDOM(
      createApplicationHtmlDocument(
        store,
        title,
        [
          {
            id: noscriptPlugin.id,
            html(items) {
              const section = globalThis.document.createElement('section')
              for (const item of items) {
                const entry = document.createElement('p')
                entry.textContent = item.id
                section.append(entry)
              }
              return [section]
            }
          }
        ],
        document
      )
    )
    try {
      assert.equal(changedTag.window.document.querySelector('noscript'), null)
      assert.ok(changedTag.window.document.querySelector('section[data-lite-wiki-plugin="@lite-wiki/noscript"]'))
    } finally {
      changedTag.window.close()
    }
    pruneHtmlRuntimeNodes(document)
    assert.equal(shell.isConnected, false)
    assert.ok(document.querySelector('noscript'))

    document.body.replaceChildren()
    persistence.flush()
    assert.deepEqual(readStore(document), store.exportItems())
    assert.deepEqual(
      resourceIds(document),
      store.exportItems().map(({ id }) => id)
    )
    persistence.stop()
    store.writeResource('停止期间', { content: { mimeType: 'text/plain', data: '' }, fields: {} })
    await Promise.resolve()
    assert.equal(resourceIds(document).includes('停止期间'), false)
    persistence.start()
    assert.equal(resourceIds(document).includes('停止期间'), true)
    const snapshot = findHtmlStoreScript(document, 'store')?.textContent
    store.writeResource('pagehide 写入', { content: { mimeType: 'text/plain', data: '' }, fields: {} })
    assert.equal(findHtmlStoreScript(document, 'store')?.textContent, snapshot)
    dom.window.dispatchEvent(new dom.window.Event('pagehide'))
    assert.deepEqual(readStore(document), store.exportItems())

    const secondDom = new JSDOM()
    try {
      syncPluginHtmlNodes(secondDom.window.document, store.exportItems(), plugins)
      assert.equal(secondDom.window.document.querySelector('section')?.ownerDocument, secondDom.window.document)
      const detachedRoot = secondDom.window.document.documentElement.cloneNode(true) as HTMLHtmlElement
      ensureHtmlStoreScript(detachedRoot, 'store')
      syncApplicationHtmlDocument(detachedRoot, store.exportItems(), plugins)
      assert.deepEqual(readStore(detachedRoot), store.exportItems())
    } finally {
      secondDom.window.close()
    }
  } finally {
    persistence.stop()
    dom.window.close()
  }
}

async function testLoadingLifecycle() {
  const plugins = [loadingPlugin, noscriptPlugin]
  const html = buildHtml(items, bootstrap, plugins)
  // dangerously 启用 scripting flag，模拟有脚本的浏览器：noscript 内容是 raw text，隐藏样式不生效。
  // jsdom 不执行 module 脚本，bootstrap 节点不会被运行。
  const dom = new JSDOM(html, { runScripts: 'dangerously' })
  const document = dom.window.document
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  const store = new ResourceStore(items)
  const persistence = new HtmlResourceStorePersistence(store, plugins, document)
  const readyListeners = new Set<() => void>()
  const host = new PluginHost({
    application: {
      document,
      resourceStore: store,
      moduleLoader: {} as import('@lite-wiki/runtime').RuntimeModuleLoader,
      compiler: {} as import('@lite-wiki/runtime').RuntimeCompiler,
      localization: {} as import('@lite-wiki/core').ApplicationHost['localization'],
      saveHtml() {},
      worker() {
        throw new Error('No Worker')
      },
      onReady(listener, options) {
        readyListeners.add(listener)
        const stop = () => {
          readyListeners.delete(listener)
        }
        options?.signal?.addEventListener('abort', stop, { once: true })
        return stop
      }
    }
  })
  // jsdom 未实现 document.adoptedStyleSheets；提供可读写的桩，使隐藏样式表的状态可以被断言。
  let adoptedSheets: readonly CSSStyleSheet[] = []
  Object.defineProperty(document, 'adoptedStyleSheets', {
    configurable: true,
    get: () => adoptedSheets,
    set: (sheets: readonly CSSStyleSheet[]) => {
      adoptedSheets = [...sheets]
    }
  })
  // loading 节点通过 Core 归属标记定位，持久化同步会重建节点，每次都重新查询。
  const loadingSelector = `div[data-lite-wiki-plugin="${loadingPlugin.id}"]`
  const loading = document.querySelector(loadingSelector)!
  const display = () => dom.window.getComputedStyle(document.querySelector(loadingSelector)!).display
  const hideRule = `body > [data-lite-wiki-plugin="${loadingPlugin.id}"] { display: none; }`
  try {
    assert.ok(loading)
    assert.equal(loading.getAttribute('data-lite-wiki-plugin'), loadingPlugin.id)
    assert.equal(loading.getAttribute('role'), 'status')
    assert.equal(loading.textContent, 'Loading…')
    assert.equal(display(), 'flex', '静态 HTML 在运行时启动前显示 loading')
    {
      // 禁用脚本时 noscript 内的隐藏样式生效，loading 不与降级列表混排。
      const staticDom = new JSDOM(html)
      try {
        assert.equal(
          staticDom.window.getComputedStyle(staticDom.window.document.querySelector(loadingSelector)!).display,
          'none',
          '禁用脚本时 loading 由 noscript 样式隐藏'
        )
      } finally {
        staticDom.window.close()
      }
    }
    persistence.start()
    host.register(packageManifest('loading'), loadingModule)
    await host.start()
    assert.equal(document.adoptedStyleSheets.length, 0, '插件激活完成时仍需等待 Shell 挂载')
    const shell = document.createElement('main')
    document.body.append(shell)
    for (const listener of readyListeners) listener()
    assert.deepEqual(
      document.adoptedStyleSheets.map((sheet) => sheet.cssRules[0]?.cssText),
      [hideRule],
      '应用就绪后通过 adopted stylesheet 隐藏 loading'
    )
    store.writeResource('loading 测试文档', { content: { mimeType: 'text/plain', data: '' }, fields: {} })
    await Promise.resolve()
    assert.equal(document.adoptedStyleSheets.length, 1, '持久化重新渲染静态节点后隐藏样式表仍然生效')

    const exportedHtml = persistence.createHtmlDocument('Loading 测试')
    const exported = new JSDOM(exportedHtml, { runScripts: 'dangerously' })
    try {
      const nextDocument = exported.window.document
      const nextLoading = nextDocument.querySelector(loadingSelector)!
      assert.equal(exported.window.getComputedStyle(nextLoading).display, 'flex', '导出的 HTML 恢复初始 loading')
      assert.equal(nextDocument.querySelector('main'), null)
      assert.ok(!exportedHtml.includes('body [data-lite-wiki'), '隐藏样式表不进入导出的 HTML')
      assert.equal(document.adoptedStyleSheets.length, 1, '导出不会改变当前页面的隐藏状态')

      const error = nextDocument.createElement('pre')
      error.setAttribute('data-lite-wiki-bootstrap-error', '')
      error.textContent = '启动失败'
      nextDocument.body.append(error)
      assert.equal(exported.window.getComputedStyle(nextLoading).display, 'none', '启动错误不会被 loading 遮挡')
    } finally {
      exported.window.close()
    }

    await host.stop()
    for (const listener of readyListeners) listener()
    assert.equal(document.adoptedStyleSheets.length, 0, '插件停止后移除隐藏样式表并退订就绪事件')
  } finally {
    await host.stop()
    persistence.stop()
    dom.window.close()
    if (descriptor) Object.defineProperty(globalThis, 'document', descriptor)
    else Reflect.deleteProperty(globalThis, 'document')
  }
}

function testPluginSelection() {
  assert.ok(resolveFirstPartyPluginDefinitions().some(({ id }) => id === loadingPlugin.id))
  assert.ok(resolveFirstPartyPluginDefinitions().some(({ id }) => id === noscriptPlugin.id))
  assert.deepEqual(
    resolveFirstPartyPluginDefinitions(['minimal-shell', 'loading']).map(({ id }) => id),
    ['@lite-wiki/loading', '@lite-wiki/minimal-shell']
  )
  assert.deepEqual(
    resolveFirstPartyPluginDefinitions(['minimal-shell']).map(({ id }) => id),
    ['@lite-wiki/minimal-shell']
  )
  assert.deepEqual(
    resolveFirstPartyPluginDefinitions(['minimal-shell', 'noscript']).map(({ id }) => id),
    ['@lite-wiki/noscript', '@lite-wiki/minimal-shell']
  )
}

// Core 样式表操作集：能力探测、幂等挂载、移除和中止清理。
{
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>')
  const descriptors = new Map<string, PropertyDescriptor | undefined>()
  for (const name of ['document', 'CSSStyleSheet']) {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, value: Reflect.get(dom.window, name) })
  }
  // jsdom 缺少 adoptedStyleSheets；提供可读写的桩，使挂载状态可以被断言。
  const adoptedStyleSheets: CSSStyleSheet[] = []
  Object.defineProperty(dom.window.document, 'adoptedStyleSheets', {
    configurable: true,
    get: () => adoptedStyleSheets,
    set: (sheets: readonly CSSStyleSheet[]) => {
      adoptedStyleSheets.length = 0
      adoptedStyleSheets.push(...sheets)
    }
  })
  try {
    const document = dom.window.document
    const sheet = new CSSStyleSheet()

    adoptStyleSheet(document, sheet)
    adoptStyleSheet(document, sheet)
    assert.deepEqual(document.adoptedStyleSheets, [sheet], '挂载幂等')

    removeAdoptedStyleSheet(document, sheet)
    removeAdoptedStyleSheet(document, sheet)
    assert.deepEqual(document.adoptedStyleSheets, [], '移除幂等')

    const controller = new AbortController()
    adoptStyleSheet(document, sheet, controller.signal)
    assert.deepEqual(document.adoptedStyleSheets, [sheet], '随生命周期挂载')
    controller.abort()
    assert.deepEqual(document.adoptedStyleSheets, [], 'signal 中止时移除')

    adoptStyleSheet(document, sheet, AbortSignal.abort())
    assert.deepEqual(document.adoptedStyleSheets, [], '已中止的 signal 不再挂载')
  } finally {
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
    dom.window.close()
  }
}

function resourceIds(root: ParentNode): string[] {
  return [...root.querySelectorAll('noscript li')].map((node) => node.textContent ?? '')
}

function readStore(root: ParentNode): unknown {
  return JSON.parse(findHtmlStoreScript(root, 'store')?.textContent ?? '')
}
