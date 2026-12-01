import {
  collectPreviewContentHandlers,
  findPreviewDependencyResolverModuleId,
  isPluginResourceBundle,
  ResourceStore
} from '@lite-wiki/core'
import { cssModuleContentType } from '@lite-wiki/css-modules/api'
import { createRecordCatalogFrom, runtimeApi, runtimeCompilerResourceId, RuntimeModuleLoader } from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { documentsBundleId } from '@lite-wiki/wiki-domain/helpers'
import { JSDOM } from 'jsdom'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import { expect, test } from 'vitest'
import type { PreviewCompileRequest } from '../packages/core/src/preview/compiler.ts'
import { createPreviewEngine } from '../packages/core/src/preview/engine.ts'
import type { PreviewWorkerRequest, PreviewWorkerResponse } from '../packages/core/src/preview/worker.ts'
import { buildLiteWiki } from './lib/build-lite-wiki.ts'

// 覆盖实际交付的 HTML：压缩模块必须能由同一 HTML 中的编译器再次处理。
test('HTML 内嵌编译器与函数包装', async () => {
  const build = await buildLiteWiki({ outputFileName: 'lite-wiki.runtime-test.html' })
  const dom = new JSDOM(await fs.readFile(build.outputFile, 'utf8'))
  const snapshot = dom.window.document.querySelector('script[data-lite-wiki="store"]')?.textContent
  expect(snapshot).toBeTruthy()
  const store = ResourceStore.fromSnapshot(JSON.parse(snapshot!))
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
  const reactBundle = store.listBundles().find((bundle) => bundle.id === '$:/plugins/@lite-wiki/react')
  expect(reactBundle?.bundleType, 'React 设施作为 Plugin Bundle 发布').toBe('plugin')
  expect(reactBundle?.entries.every((entry) => entry.id.startsWith('$:/plugins/@lite-wiki/react/'))).toBeTruthy()
  expect(reactBundle?.moduleAliases?.['@lite-wiki/react/hooks']).toBe('$:/plugins/@lite-wiki/react/hooks.js')
  expect(
    readWikiDomainImportResolvers(store),
    'liteWiki.importResolvers 声明随 manifest 进入插件 Bundle'
  ).toStrictEqual(['documents'])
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
    for (const record of loader.catalog.list()) {
      if (['application/javascript', 'text/typescript', 'text/tsx', 'text/jsx'].includes(record.content.mimeType)) {
        await loader.import(record.id)
      }
    }
    expect(checked).toContain('$:/plugins/@lite-wiki/wiki-shell/catalog.js')
    expect(checked).toContain('$:/plugins/@lite-wiki/wiki-shell/mount.js')
    expect(checked.length > 50).toBeTruthy()
    await testBuiltPreviewWorker(store, 'http:')
    await testBuiltPreviewWorker(store, 'file:')
  } finally {
    await loader.dispose()
    dom.window.close()
  }
}, 180_000)

/** 在独立 realm 中执行真实 Worker 和 bootstrap，避免主进程的编译器掩盖初始化问题。 */
async function testBuiltPreviewWorker(store: ResourceStore, protocol: 'http:' | 'file:'): Promise<void> {
  const importResolvers = readWikiDomainImportResolvers(store)
  const sources = new Map<string, string>()
  const originalDescriptors = new Map(
    ['Blob', 'Worker', 'location'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)])
  )
  const originalCreateObjectUrl = URL.createObjectURL
  const originalRevokeObjectUrl = URL.revokeObjectURL
  const importedScripts: string[] = []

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
      vm.runInContext(sources.get(url)!, context, { filename: url })
    }

    postMessage(message: PreviewWorkerRequest): void {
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
  let engine: ReturnType<typeof createPreviewEngine> | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    engine = createPreviewEngine(store)
    const plainText = ' # 文本\r\n  <b>不解析</b>\nimport Missing from \'not-a-dependency\'\n'
    const contentHandlers = collectPreviewContentHandlers(store)
    expect(Object.keys(contentHandlers)).not.toContain('text/plain')
    expect(Object.keys(contentHandlers)).not.toContain('text/css')
    const request: PreviewCompileRequest = {
      contentHandlers,
      currentEntity: {
        path: 'Worker 测试',
        title: 'Worker 测试',
        contentType: 'text/mdx',
        pool: 'documents',
        source:
          'import Button from \'$:/components/Button.tsx\'\nimport RuntimeNotes from \'运行时说明\' with { resolver: \'documents\' }\nimport plainText from \'纯文本\' with { resolver: \'documents\' }\n\n# Worker 测试\n\n<Button />\n\n<RuntimeNotes />\n\n{plainText}\n\n| 项目 | 状态 |\n| --- | --- |\n| MDX | 正常 |'
      },
      dependencyResolver: findPreviewDependencyResolverModuleId(store),
      hostModules: ['react', 'react/jsx-runtime', '@lite-wiki/mdx/components'],
      importResolvers,
      modules: [],
      pools: {
        components: [
          {
            path: 'Button.tsx',
            title: 'Button',
            contentType: 'text/tsx',
            pool: 'components',
            source:
              "import classes from './Button.module.css'\nexport default function Button() { return <button className={classes.root}>Worker</button> }"
          }
        ],
        documents: [
          {
            path: '运行时说明',
            title: '运行时说明',
            contentType: 'text/markdown',
            pool: 'documents',
            source: '# 运行时说明\n\n[返回首页](Worker 测试)'
          },
          {
            path: '纯文本',
            title: '纯文本',
            contentType: 'text/plain',
            pool: 'documents',
            source: plainText
          }
        ]
      },
      styles: [{ path: 'Button.module.css', text: '.root { color: red; }', type: cssModuleContentType }]
    }
    const result = await Promise.race([
      engine.compile(request),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`${protocol} Preview Worker 编译超时。`)), 5000)
      })
    ])
    expect(result.current.source).toMatch(/react\/jsx-runtime/)
    expect(result.current.source).toMatch(/table/)
    expect(result.current.dependencies).toStrictEqual([
      { path: 'Button.tsx', pool: 'components' },
      { path: '运行时说明', pool: 'documents' },
      { path: '纯文本', pool: 'documents' }
    ])
    expect(result.pools.components?.['Button.tsx']?.source).toMatch(/react\/jsx-runtime/)
    expect(result.pools.documents?.['运行时说明']?.source).toMatch(/react\/jsx-runtime/)
    expect(result.pools.documents?.['纯文本']).toMatchObject({
      dependencies: [],
      source: `export default ${JSON.stringify(plainText)};`
    })
    expect(result.styles['Button.module.css']).toBeTruthy()
    const cached = await engine.compile(request)
    expect(cached.cache.hits >= 3).toBeTruthy()

    const standardSource = [
      'import value from \'$:/example/value.js\'',
      'import sheet from \'./theme.css\' with { type: \'css\' }',
      'import data from \'./data.json\' with { type: \'json\' }',
      'export const readText = () => import(\'./note.txt\', { with: { type: \'text\' } })',
      'export default { value, sheet, data }'
    ].join('\n')
    const standard = await engine.compile({
      currentEntity: {
        contentType: 'text/javascript',
        path: 'entry.js',
        pool: 'example',
        source: standardSource,
        title: 'entry.js'
      },
      hostModules: [],
      importResolvers: [],
      modules: [{ path: '$:/example/value.js', type: 'application/javascript', text: '' }],
      pools: {},
      styles: []
    })
    expect(standard.current).toMatchObject({ source: standardSource, dependencies: [] })
    expect(standard.styles).toStrictEqual({})
    // bootstrap 只剩 core 编译器；内容编译 handler 经初始化 records 走模块目录加载。
    expect(importedScripts.length).toBe(protocol === 'http:' ? 1 : 0)
  } finally {
    if (timeout) clearTimeout(timeout)
    engine?.dispose()
    URL.createObjectURL = originalCreateObjectUrl
    URL.revokeObjectURL = originalRevokeObjectUrl
    for (const [name, descriptor] of originalDescriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
}

function readWikiDomainImportResolvers(store: ResourceStore): readonly string[] {
  return (
    store
      .listBundles()
      .flatMap((bundle) => (isPluginResourceBundle(bundle) ? [bundle] : []))
      .find((bundle) => bundle.manifest.id === '@lite-wiki/wiki-domain')?.manifest.importResolvers ?? []
  )
}
