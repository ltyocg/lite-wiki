import { ResourceStore } from '@lite-wiki/core'
import { createRuntimeModuleLoader, runtimeApi, runtimeCompilerResourceId } from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { JSDOM } from 'jsdom'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import { expect, test } from 'vitest'
import { createStoreRuntimeCatalog } from '../packages/core/src/hot-reload.ts'
import type { PreviewCompileRequest } from '../plugins/preview/src/preview-compiler.ts'
import { createPreviewEngine } from '../plugins/preview/src/preview-engine.ts'
import type { PreviewWorkerRequest, PreviewWorkerResponse } from '../plugins/preview/src/preview-worker.ts'
import { buildLiteWiki } from './lib/build-lite-wiki.ts'
import { previewWorker } from './lib/plugin-fixtures.ts'

// 覆盖实际交付的 HTML：压缩模块必须能由同一 HTML 中的编译器再次处理。
test('HTML 内嵌编译器与函数包装', async () => {
  const build = await buildLiteWiki({ outputFileName: 'lite-wiki.runtime-test.html' })
  const dom = new JSDOM(await fs.readFile(build.outputFile, 'utf8'))
  const snapshot = dom.window.document.querySelector('script[data-lite-wiki="store"]')?.textContent
  expect(snapshot).toBeTruthy()
  const store = ResourceStore.fromSnapshot(JSON.parse(snapshot!))
  expect(
    store.listResources().some((record) => /\/build\.(?:js|ts)$/.test(record.id)),
    'Build Host 入口不进入应用资源目录'
  ).toBe(false)
  const compilerRecord = store.getResource(runtimeCompilerResourceId)
  expect(compilerRecord).toBeTruthy()
  runtimeInitializationApi.clear()
  vm.runInThisContext(compilerRecord!.content.data, { filename: runtimeCompilerResourceId })
  const compiler = runtimeApi.readRuntimeCompiler()
  const catalog = createStoreRuntimeCatalog(store)
  const reactBundle = store.listBundles().find((bundle) => bundle.id === '$:/plugins/@lite-wiki/react')
  expect(reactBundle?.bundleType, 'React 设施作为 Plugin Bundle 发布').toBe('plugin')
  expect(reactBundle?.entries.every((entry) => entry.id.startsWith('$:/plugins/@lite-wiki/react/'))).toBeTruthy()
  const checked: string[] = []
  const loader = createRuntimeModuleLoader(catalog, {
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
    expect(checked.includes('$:/plugins/@lite-wiki/workspace-ui/components/LayoutSidebar.js')).toBeTruthy()
    expect(checked.includes('$:/plugins/@lite-wiki/workspace-ui/layout.js')).toBeTruthy()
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
    engine = createPreviewEngine(store, { worker: previewWorker(store) })
    const request: PreviewCompileRequest = {
      components: [
        {
          path: 'Button.tsx',
          title: 'Button',
          kind: 'component',
          contentType: 'text/tsx',
          source:
            "import classes from './Button.module.css'\nexport default function Button() { return <button className={classes.root}>Worker</button> }"
        }
      ],
      currentEntity: {
        path: 'Worker 测试',
        title: 'Worker 测试',
        kind: 'document',
        contentType: 'text/mdx',
        source:
          "import Button from 'Button.tsx' with { bundle: 'components' }\nimport RuntimeNotes from '运行时说明' with { bundle: 'documents' }\n\n# Worker 测试\n\n<Button />\n\n<RuntimeNotes />\n\n| 项目 | 状态 |\n| --- | --- |\n| MDX | 正常 |"
      },
      documents: [
        {
          path: '运行时说明',
          title: '运行时说明',
          kind: 'document',
          contentType: 'text/markdown',
          source: '# 运行时说明\n\n[返回首页](Worker 测试)'
        }
      ],
      modules: [],
      styles: [{ path: 'Button.module.css', text: '.root { color: red; }', type: 'text/css' }]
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
      { bundle: 'components', path: 'Button.tsx' },
      { bundle: 'documents', path: '运行时说明' }
    ])
    expect(result.components['Button.tsx'].source).toMatch(/react\/jsx-runtime/)
    expect(result.documents['运行时说明'].source).toMatch(/react\/jsx-runtime/)
    expect(result.styles['Button.module.css']).toBeTruthy()
    const cached = await engine.compile(request)
    expect(cached.cache.hits >= 3).toBeTruthy()
    expect(importedScripts.length).toBe(protocol === 'http:' ? 3 : 0)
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
