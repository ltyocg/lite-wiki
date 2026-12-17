import {
  assertPluginHtmlDefinition,
  createApplicationHtmlDocument,
  definePluginHtml,
  ensureHtmlStoreScript,
  findHtmlStoreScript,
  type PluginHtmlDefinition,
  type PluginHtmlRenderer,
  pruneHtmlRuntimeNodes,
  ResourceStore,
  serializeApplicationHtmlDocument,
  startHtmlResourceStorePersistence,
  type StoreItem,
  syncApplicationHtmlDocument,
  syncPluginHtmlNodes
} from '@lite-wiki/core'
import loadingActivation from '@lite-wiki/loading'
import { JSDOM } from 'jsdom'
import { expect, test } from 'vitest'
import { ApplicationPluginHost } from '../packages/core/src/application/plugin-host.ts'
import loadingHtml from '../plugins/loading/src/html.ts'
import noscriptHtml from '../plugins/noscript/src/html.ts'
import { inspectBuiltArtifact, withBuiltArtifact } from './lib/built-artifact.ts'
import { installAdoptedStyleSheetsStub, installAttributeStyleMapStub, installPopoverStub } from './lib/dom-stubs.ts'
import { resolveFirstPartyPlugin } from './lib/first-party-plugin-catalog.ts'
import { buildHtml } from './lib/html.ts'
import { fixtureLocalization } from './lib/localization-fixtures.ts'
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
async function withRendererDocument(run: () => void | Promise<void>): Promise<void> {
  const rendererDom = new JSDOM()
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: rendererDom.window.document })
  try {
    await run()
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'document', descriptor)
    else Reflect.deleteProperty(globalThis, 'document')
    rendererDom.window.close()
  }
}

test('Store 快照中的特殊文本可无损导出和重新读取', () => withRendererDocument(testStoreTextSerialization))
test('HTML 构建与重新解析', () => withRendererDocument(testBuildAndReparse))
test('多插件节点归属与同步清理', () => withRendererDocument(testMultiplePluginNodes))
test('HTML 换行与缩进保留', () => withRendererDocument(testHtmlLineBreaks))
test('HTML 序列化保留文档内容', () => withRendererDocument(testHtmlSerializationPreservesContent))
test('插件 HTML 声明校验', () => withRendererDocument(testDeclarations))
test('持久化、导出与重新解析', () => withRendererDocument(testPersistenceAndExport))
test('loading 插件生命周期', testLoadingLifecycle)
test('一方插件选择', testPluginSelection)

test.each(['minimal-ui', '默认 Wiki'])(
  '%s 产物可测量且发布的别名都有目标',
  async (label) => {
    const minimal = label === 'minimal-ui'
    const options = minimal ? { pluginPackages: [resolveFirstPartyPlugin(label)] } : {}
    await withBuiltArtifact(minimal ? label : 'default-wiki', options, (html) => {
      const artifact = inspectBuiltArtifact(html)
      expect(artifact.bytes.boot).toBeGreaterThan(0)
      expect(artifact.bytes.compiler).toBeGreaterThan(0)
      expect(artifact.plugins.filter(({ ui }) => ui).map(({ id }) => id)).toEqual([
        minimal ? '@lite-wiki/minimal-ui' : '@lite-wiki/wiki-ui'
      ])
      if (minimal) expect(artifact.plugins).toHaveLength(1)
      for (const [alias, id] of artifact.aliases) expect(artifact.ids.has(id), `${alias} → ${id}`).toBe(true)
      const executor = artifact.aliases.get('@lite-wiki/worker-executor')
      if (minimal) {
        expect(executor).toBeUndefined()
        expect(artifact.bytes.workerExecutor).toBe(0)
        expect(artifact.bytes.contentCompiler).toBe(0)
        expect([...artifact.ids].filter((id) => /\b(?:wiki-domain|mdx|react|css-modules)\b/.test(id))).toEqual([])
      } else {
        expect(executor).toBe('$:/plugins/@lite-wiki/worker-executor/executor.js')
        const ui = artifact.plugins.find(({ ui }) => ui)!.ui!
        expect(artifact.traceImport(ui, executor!)).toContain('$:/plugins/@lite-wiki/content-compiler/engine.js')
        const compiler = artifact.aliases.get('@lite-wiki/content-compiler')!
        expect(artifact.traceImport(ui, compiler)).toContain('$:/plugins/@lite-wiki/wiki-ui/ui/page-loader.js')
        for (const id of [
          '$:/plugins/@lite-wiki/worker-executor/worker.js',
          '$:/plugins/@lite-wiki/content-compiler/compiler.js',
          '$:/plugins/@lite-wiki/wiki-ui/ui/editor-preview.js'
        ])
          expect(artifact.ids.has(id), id).toBe(true)
      }
    })
  },
  120_000
)

function testStoreTextSerialization() {
  const dom = new JSDOM()
  const document = dom.window.document
  try {
    syncApplicationHtmlDocument(document, items, [noscriptPlugin])
    const rawJson = JSON.stringify(items)
    expect(findHtmlStoreScript(document)?.textContent).toBe(rawJson)
    expect(resourceIds(document)).toStrictEqual(items.map(({ id }) => id))
    const serialized = serializeApplicationHtmlDocument(document)
    expect(findHtmlStoreScript(document)?.textContent).toBe(rawJson)
    expect(serialized).toBe(serializeApplicationHtmlDocument(document))
    const safe = new JSDOM(serialized)
    try {
      expect(readStore(safe.window.document)).toStrictEqual(items)
      expect(safe.window.document.getElementById('injected')).toBe(null)
      expect(resourceIds(safe.window.document)).toStrictEqual(items.map(({ id }) => id))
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
      expect(document.title).toBe(title)
      expect(document.documentElement.lang).toBe('zh-CN')
      expect(document.documentElement.getAttribute('data-theme')).toBe('light dark')
      expect(document.querySelector('meta[charset]')?.getAttribute('charset')).toBe('UTF-8')
      expect(document.querySelector('meta[name="viewport"]')?.getAttribute('content')).toBe(
        'width=device-width, initial-scale=1.0'
      )
      expect(document.querySelector('script[data-lite-wiki="bootstrap"]')?.textContent).toBe(bootstrap)
      expect(readStore(document)).toStrictEqual(items)
      expect(document.querySelectorAll('script').length).toBe(2)
      expect(document.getElementById('injected')).toBe(null)
      expect([...document.body.children].map((node) => node.localName)).toStrictEqual([
        'script',
        'script',
        'section',
        'footer',
        'noscript'
      ])
      expect(document.querySelector('section > p')?.textContent).toBe('2 items')
      if (runScripts === undefined) expect(resourceIds(document)).toStrictEqual(items.map(({ id }) => id))
      syncApplicationHtmlDocument(document, items, [summaryPlugin, noscriptPlugin])
      expect(resourceIds(document)).toStrictEqual(items.map(({ id }) => id))
    } finally {
      dom.window.close()
    }
  }
  expect(html).toBe(buildHtml(items, bootstrap, [summaryPlugin, noscriptPlugin], title))
  const empty = new JSDOM(buildHtml(items, bootstrap, []))
  try {
    expect(empty.window.document.querySelector('noscript')).toBe(null)
    expect(empty.window.document.querySelector('[data-lite-wiki="plugin-html"]')).toBe(null)
    expect(readStore(empty.window.document)).toStrictEqual(items)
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
    expect(imageDom.window.document.querySelector('img')?.alt).toBe(specialId)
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
    expect(readSections().map((node) => node.textContent)).toStrictEqual(['first: 2', 'second: 2'])
    expect(readSections()[0]!.getAttributeNames()).toStrictEqual(['data-lite-wiki', 'data-lite-wiki-plugin'])
    expect(document.querySelector('section[data-lite-wiki-plugin="@example/other"]')?.textContent).toBe('other plugin')

    document.body.append(readSections()[0]!.cloneNode(true))
    syncApplicationHtmlDocument(document, [], [multiplePlugin, otherPlugin])
    expect(readSections().map((node) => node.textContent)).toStrictEqual(['first: 0', 'second: 0'])
    expect(document.querySelector('section[data-lite-wiki-plugin="@example/other"]')?.textContent).toBe('other plugin')
  } finally {
    dom.window.close()
  }
}

function testHtmlLineBreaks() {
  const bootScript = 'const text = "><";\n  console.log(text);\n\n// 保留脚本内部的换行和缩进'
  const html = buildHtml([], bootScript, [noscriptPlugin], '换行测试')
  expect(html).toBe(`<!DOCTYPE html>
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
`)
  const dom = new JSDOM(html)
  try {
    const document = dom.window.document
    expect(document.querySelector('script[data-lite-wiki="bootstrap"]')?.textContent).toBe(bootScript)
    expect(readStore(document)).toStrictEqual([])
    expect(serializeApplicationHtmlDocument(document)).toBe(html)
    const nextItems: StoreItem[] = [
      { id: '文档一', content: { mimeType: 'text/plain', data: '原文\n  保留缩进\n\n末尾' }, fields: {} },
      { id: '文档二', content: { mimeType: 'text/plain', data: '' }, fields: {} }
    ]
    const store = new ResourceStore(nextItems)
    const exported = createApplicationHtmlDocument(store.exportItems(), '换行测试', [noscriptPlugin], document)
    expect(exported.includes('<ul><li>文档一</li><li>文档二</li></ul></noscript>\n</body>\n</html>\n')).toBeTruthy()
    const reopened = new JSDOM(exported)
    try {
      expect(readStore(reopened.window.document)).toStrictEqual(nextItems)
      expect(reopened.window.document.querySelector('script[data-lite-wiki="bootstrap"]')?.textContent).toBe(bootScript)
      expect(resourceIds(reopened.window.document)).toStrictEqual(['文档一', '文档二'])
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
  installAttributeStyleMapStub(document)
  try {
    syncApplicationHtmlDocument(document, items, [noscriptPlugin])
    const list = document.querySelector('noscript > ul')
    expect(list).toBeTruthy()
    expect(list!.childNodes.length).toBe(list!.children.length)
    expect(document.body.childNodes.length).toBe(document.body.children.length)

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
    preserveSpace.attributeStyleMap.set('white-space', 'pre-wrap')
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
    expect(document.documentElement.outerHTML).toBe(original)
    for (const node of [mixed, pre, textarea, inline, spacedInline, preserveSpace, svg, metadata]) {
      expect(serialized.includes(node.outerHTML)).toBeTruthy()
    }
    expect(serialized.includes(`\n${container.outerHTML}\n</body>`)).toBeTruthy()
    const reopened = new JSDOM(serialized)
    try {
      expect(readStore(reopened.window.document)).toStrictEqual(items)
      expect(reopened.window.document.querySelector('section')?.getAttribute('title')).toBe(
        container.getAttribute('title')
      )
      expect(reopened.window.document.querySelector('p')?.textContent).toBe(mixed.textContent)
      expect(reopened.window.document.querySelector('pre')?.textContent).toBe(pre.textContent)
      expect(reopened.window.document.querySelector('textarea')?.textContent).toBe(textarea.textContent)
      expect(reopened.window.document.querySelector('svg')?.outerHTML).toBe(svg.outerHTML)
      expect(serializeApplicationHtmlDocument(reopened.window.document)).toBe(serialized)
    } finally {
      reopened.window.close()
    }
  } finally {
    dom.window.close()
  }
}

function testDeclarations() {
  expect(() => definePluginHtml(null as unknown as PluginHtmlRenderer)).toThrow(/HTML renderer must be a function/)
  for (const html of [{}, null, 'render', []]) {
    const plugin = { ...summaryPlugin, html } as unknown as PluginHtmlDefinition
    expect(() => assertPluginHtmlDefinition(plugin)).toThrow(/HTML renderer must be a function/)
    expect(() => buildHtml(items, '', [plugin])).toThrow(/HTML renderer must be a function/)
  }
  expect(() => buildHtml(items, '', [noscriptPlugin, noscriptPlugin])).toThrow(/Duplicate HTML plugin ID/)
  expect(() => buildHtml(items, '', [{ ...summaryPlugin, id: 'INVALID' }])).toThrow(/Invalid plugin ID format/)
  // 返回值的合法性由同步时的运行时校验把关：非数组返回值、非元素值和文档结构标签都必须拒绝。
  for (const html of [() => 'html', () => null]) {
    const plugin = { ...summaryPlugin, html } as unknown as PluginHtmlDefinition
    expect(() => buildHtml(items, '', [plugin])).toThrow(/must return an array of HTMLElements/)
  }
  expect(() =>
    buildHtml(items, '', [{ ...summaryPlugin, html: () => [globalThis.document.createElement('body')] }])
  ).toThrow(/must return an array of HTMLElements/)
  // 外来文档的节点不再报错：同步时收养进宿主文档。
  const foreignDom = new JSDOM()
  try {
    const foreignElement = foreignDom.window.document.createElement('div')
    foreignElement.textContent = 'foreign document'
    const adopted = new JSDOM(buildHtml(items, '', [{ ...summaryPlugin, html: () => [foreignElement] }]))
    try {
      const adoptedElement = adopted.window.document.querySelector('div[data-lite-wiki="plugin-html"]')
      expect(adoptedElement?.textContent).toBe('foreign document')
      expect(adoptedElement?.ownerDocument).toBe(adopted.window.document)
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
  let controller = new dom.window.AbortController()
  try {
    const persistence = startHtmlResourceStorePersistence(store, plugins, document, controller.signal)
    expect(document.querySelector('noscript')).toBeTruthy()
    expect(document.querySelectorAll('[data-lite-wiki="plugin-html"]').length).toBe(3)
    store.writeResource('新增文档', { content: { mimeType: 'text/plain', data: '' }, fields: {} })
    store.writeResource('第二个文档', { content: { mimeType: 'text/plain', data: '' }, fields: {} })
    await Promise.resolve()
    expect(document.querySelector('noscript')).toBeTruthy()
    expect(document.querySelector('section')?.textContent).toBe('4 items')
    expect(document.querySelector('section')?.getAttribute('title')).toBe('存在新增资源')
    expect(resourceIds(document)).toStrictEqual(store.exportItems().map(({ id }) => id))
    store.deleteResource('第二个文档')
    await Promise.resolve()
    expect(resourceIds(document)).toStrictEqual(store.exportItems().map(({ id }) => id))

    store.deleteResource('新增文档')
    await Promise.resolve()
    expect(document.querySelector('section')?.getAttribute('title')).toBe(null)
    store.writeResource('新增文档', { content: { mimeType: 'text/plain', data: '' }, fields: {} })
    await Promise.resolve()

    document.body.append(document.querySelector('noscript')!.cloneNode(true))
    const stale = document.createElement('div')
    stale.setAttribute('data-lite-wiki', 'plugin-html')
    stale.setAttribute('data-lite-wiki-plugin', '@example/removed')
    document.body.append(stale)
    persistence.flush()
    expect(document.querySelectorAll('[data-lite-wiki="plugin-html"]').length).toBe(3)
    expect(stale.isConnected).toBe(false)
    expect(document.querySelector('noscript')).toBeTruthy()

    const ui = document.createElement('main')
    ui.id = 'runtime-ui'
    document.body.append(ui)
    const currentHtml = document.documentElement.outerHTML
    const exported = createApplicationHtmlDocument(store.exportItems(), title, plugins, document)
    expect(document.documentElement.outerHTML).toBe(currentHtml)
    const reopened = new JSDOM(exported)
    try {
      expect(reopened.window.document.title).toBe(title)
      expect(readStore(reopened.window.document)).toStrictEqual(store.exportItems())
      expect(resourceIds(reopened.window.document)).toStrictEqual(store.exportItems().map(({ id }) => id))
      expect(reopened.window.document.getElementById('runtime-ui')).toBe(null)
      expect(reopened.window.document.querySelector('section > p')?.textContent).toBe('3 items')
      expect(reopened.window.document.querySelector('script[data-lite-wiki="bootstrap"]')?.textContent).toBe(bootstrap)
    } finally {
      reopened.window.close()
    }
    persistence.flush()
    expect(createApplicationHtmlDocument(store.exportItems(), title, plugins, document)).toBe(exported)

    const withoutPlugin = new JSDOM(createApplicationHtmlDocument(store.exportItems(), title, [], document))
    try {
      expect(withoutPlugin.window.document.querySelector('[data-lite-wiki="plugin-html"]')).toBe(null)
      expect(withoutPlugin.window.document.querySelector('noscript')).toBe(null)
      expect(readStore(withoutPlugin.window.document)).toStrictEqual(store.exportItems())
    } finally {
      withoutPlugin.window.close()
    }
    expect(document.querySelectorAll('[data-lite-wiki="plugin-html"]').length).toBe(3)

    const changedTag = new JSDOM(
      createApplicationHtmlDocument(
        store.exportItems(),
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
      expect(changedTag.window.document.querySelector('noscript')).toBe(null)
      expect(
        changedTag.window.document.querySelector('section[data-lite-wiki-plugin="@lite-wiki/noscript"]')
      ).toBeTruthy()
    } finally {
      changedTag.window.close()
    }
    pruneHtmlRuntimeNodes(document)
    expect(ui.isConnected).toBe(false)
    expect(document.querySelector('noscript')).toBeTruthy()

    document.body.replaceChildren()
    persistence.flush()
    expect(readStore(document)).toStrictEqual(store.exportItems())
    expect(resourceIds(document)).toStrictEqual(store.exportItems().map(({ id }) => id))
    const beforeAbort = readStore(document)
    store.writeResource('已排队的写回', { content: { mimeType: 'text/plain', data: '' }, fields: {} })
    controller.abort()
    store.writeResource('停止期间', { content: { mimeType: 'text/plain', data: '' }, fields: {} })
    dom.window.dispatchEvent(new dom.window.Event('pagehide'))
    await Promise.resolve()
    expect(readStore(document), '中止会取消已排队的写回和页面监听').toStrictEqual(beforeAbort)

    persistence.flush()
    expect(readStore(document), '中止后仍能显式写回').toStrictEqual(store.exportItems())
    store.writeResource('恢复前写入', { content: { mimeType: 'text/plain', data: '' }, fields: {} })
    controller = new dom.window.AbortController()
    startHtmlResourceStorePersistence(store, plugins, document, controller.signal)
    expect(resourceIds(document)).toContain('恢复前写入')
    const snapshot = findHtmlStoreScript(document)?.textContent
    store.writeResource('pagehide 写入', { content: { mimeType: 'text/plain', data: '' }, fields: {} })
    expect(findHtmlStoreScript(document)?.textContent).toBe(snapshot)
    dom.window.dispatchEvent(new dom.window.Event('pagehide'))
    expect(readStore(document)).toStrictEqual(store.exportItems())

    const secondDom = new JSDOM()
    try {
      syncPluginHtmlNodes(secondDom.window.document, store.exportItems(), plugins)
      expect(secondDom.window.document.querySelector('section')?.ownerDocument).toBe(secondDom.window.document)
      const detachedRoot = secondDom.window.document.documentElement.cloneNode(true) as HTMLHtmlElement
      ensureHtmlStoreScript(detachedRoot)
      syncApplicationHtmlDocument(detachedRoot, store.exportItems(), plugins)
      expect(readStore(detachedRoot)).toStrictEqual(store.exportItems())
    } finally {
      secondDom.window.close()
    }
  } finally {
    controller.abort()
    dom.window.close()
  }
}

async function testLoadingLifecycle() {
  const plugins = [loadingPlugin, noscriptPlugin]
  const html = buildHtml(items, bootstrap, plugins)
  const dom = new JSDOM(html)
  const document = dom.window.document
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  const store = new ResourceStore(items)
  const controller = new dom.window.AbortController()
  const readyListeners = new Set<() => void>()
  const host = new ApplicationPluginHost({
    listEnabledPlugins: () => [packageManifest('loading')],
    document,
    resourceStore: store,
    moduleLoader: {
      createScope() {
        throw new Error('Loading UI 不创建作用域')
      }
    },
    localization: fixtureLocalization(),
    saveHtml: async () => {},
    onReady(listener, { signal } = {}) {
      signal?.throwIfAborted()
      readyListeners.add(listener)
      signal?.addEventListener('abort', () => readyListeners.delete(listener), { once: true })
    }
  })
  // jsdom 未实现 document.adoptedStyleSheets；提供可读写的桩，使隐藏样式表的状态可以被断言。
  installAdoptedStyleSheetsStub(document)
  const shownPopovers = installPopoverStub(document)
  // loading 节点通过 Core 归属标记定位，持久化同步会重建节点，每次都重新查询。
  const loadingOwner = `[data-lite-wiki-plugin="${loadingPlugin.id}"]`
  const loadingSelector = `${loadingOwner}[role="status"]`
  const currentLoading = () => document.querySelector<HTMLElement>(loadingSelector)!
  const hidesLoading = (rules: CSSRuleList) =>
    Array.from(rules).some(
      (rule) =>
        rule instanceof dom.window.CSSStyleRule &&
        rule.style.getPropertyValue('display') === 'none' &&
        currentLoading().matches(rule.selectorText)
    )
  const hiddenByAdoptedStyle = () => document.adoptedStyleSheets.some((sheet) => hidesLoading(sheet.cssRules))
  try {
    const loading = currentLoading()
    expect(loading).toBeTruthy()
    expect(loading.textContent).toBe('Loading…')
    expect(loading.hasAttribute('popover')).toBe(false)
    expect(dom.window.getComputedStyle(loading).display, '静态 HTML 在运行时启动前显示 loading').toBe('flex')
    // jsdom 不评估 scripting 媒体特性；检查规则确实针对加载遮罩。
    const style = document.querySelector<HTMLStyleElement>(`style${loadingOwner}`)!
    const withoutScripts = Array.from(style.sheet!.cssRules).find(
      (rule): rule is CSSMediaRule =>
        rule instanceof dom.window.CSSMediaRule && rule.conditionText === '(scripting: none)'
    )
    expect(withoutScripts && hidesLoading(withoutScripts.cssRules), '禁用脚本时隐藏 loading').toBe(true)

    const persistence = startHtmlResourceStorePersistence(store, plugins, document, controller.signal)
    expect(dom.window.getComputedStyle(currentLoading()).display, '重建静态节点不提前隐藏 loading').toBe('flex')
    host.register(packageManifest('loading'), () => loadingActivation)
    await host.lifecycle.start()
    expect(document.adoptedStyleSheets.length, '插件激活完成时仍需等待主界面挂载').toBe(0)
    const openedLoading = currentLoading()
    expect(openedLoading.getAttribute('popover')).toBe('manual')
    expect(shownPopovers.has(openedLoading), '插件激活后将遮罩送入顶层').toBe(true)

    persistence.flush()
    await Promise.resolve()
    const replacedLoading = currentLoading()
    expect(replacedLoading).not.toBe(openedLoading)
    expect(shownPopovers.has(replacedLoading), '就绪前重建的遮罩仍进入顶层').toBe(true)

    const ui = document.createElement('main')
    document.body.append(ui)
    for (const listener of readyListeners) listener()
    expect(replacedLoading.hasAttribute('popover'), '应用就绪后退出顶层').toBe(false)
    expect(hiddenByAdoptedStyle(), '应用就绪后通过 adopted stylesheet 隐藏 loading').toBe(true)
    store.writeResource('loading 测试文档', { content: { mimeType: 'text/plain', data: '' }, fields: {} })
    await Promise.resolve()
    expect(hiddenByAdoptedStyle(), '持久化重新渲染静态节点后隐藏样式表仍然生效').toBe(true)

    persistence.flush()
    await Promise.resolve()
    expect(shownPopovers.has(currentLoading()), '就绪后重建的遮罩不会再进入顶层').toBe(false)
    const exportedHtml = createApplicationHtmlDocument(store.exportItems(), 'Loading 测试', plugins, document)
    const exported = new JSDOM(exportedHtml)
    try {
      const nextDocument = exported.window.document
      const nextLoading = nextDocument.querySelector(loadingSelector)!
      expect(nextLoading.hasAttribute('popover')).toBe(false)
      expect(exported.window.getComputedStyle(nextLoading).display, '导出的 HTML 恢复初始 loading').toBe('flex')
      expect(nextDocument.querySelector('main')).toBe(null)
      expect(hiddenByAdoptedStyle(), '导出后当前页面维持隐藏状态').toBe(true)

      const error = nextDocument.createElement('pre')
      error.setAttribute('data-lite-wiki-bootstrap-error', '')
      error.textContent = '启动失败'
      nextDocument.body.append(error)
      expect(exported.window.getComputedStyle(nextLoading).display, '启动错误不会被 loading 遮挡').toBe('none')
      error.remove()
      nextDocument.body.append(nextDocument.createElement('lw-runtime-error'))
      expect(exported.window.getComputedStyle(nextLoading).display, '热更新错误不会被 loading 遮挡').toBe('none')
    } finally {
      exported.window.close()
    }

    await host.lifecycle.stop()
    for (const listener of readyListeners) listener()
    expect(document.adoptedStyleSheets.length, '插件停止后移除隐藏样式表并退订就绪事件').toBe(0)
  } finally {
    await host.lifecycle.stop()
    controller.abort()
    dom.window.close()
    if (descriptor) Object.defineProperty(globalThis, 'document', descriptor)
    else Reflect.deleteProperty(globalThis, 'document')
  }
}

function testPluginSelection() {
  expect(resolveFirstPartyPluginDefinitions().some(({ id }) => id === '@lite-wiki/wiki-ui')).toBe(true)
  expect(() => resolveFirstPartyPluginDefinitions(['loading'])).toThrow('Expected at least one enabled Application UI.')
  expect(
    resolveFirstPartyPluginDefinitions(['minimal-ui', 'tiddlywiki-ui'])
      .filter(({ ui }) => ui !== undefined)
      .map(({ id }) => id)
  ).toEqual(['@lite-wiki/minimal-ui', '@lite-wiki/tiddlywiki-ui'])
  expect(resolveFirstPartyPluginDefinitions().some(({ id }) => id === loadingPlugin.id)).toBeTruthy()
  expect(resolveFirstPartyPluginDefinitions().some(({ id }) => id === noscriptPlugin.id)).toBeTruthy()
  expect(resolveFirstPartyPluginDefinitions(['minimal-ui', 'loading']).map(({ id }) => id)).toStrictEqual([
    '@lite-wiki/loading',
    '@lite-wiki/minimal-ui'
  ])
  expect(resolveFirstPartyPluginDefinitions(['minimal-ui']).map(({ id }) => id)).toStrictEqual([
    '@lite-wiki/minimal-ui'
  ])
  expect(resolveFirstPartyPluginDefinitions(['minimal-ui', 'noscript']).map(({ id }) => id)).toStrictEqual([
    '@lite-wiki/minimal-ui',
    '@lite-wiki/noscript'
  ])
}

function resourceIds(root: ParentNode): string[] {
  return [...root.querySelectorAll('noscript li')].map((node) => node.textContent ?? '')
}

function readStore(root: ParentNode): unknown {
  return JSON.parse(findHtmlStoreScript(root)?.textContent ?? '')
}
