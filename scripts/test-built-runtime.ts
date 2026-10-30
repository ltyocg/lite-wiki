import { ResourceStore } from '@lite-wiki/core'
import { createStoreRuntimeCatalog } from '../packages/core/src/hot-reload.ts'
import { createPreviewEngine } from '../plugins/preview/src/preview-engine.ts'
import type {
  PreviewCompileRequest,
  PreviewWorkerRequest,
  PreviewWorkerResponse,
} from '../plugins/preview/src/preview-types.ts'
import { createRuntimeModuleLoader, runtimeApi, runtimeCompilerResourceId } from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { JSDOM } from 'jsdom'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import { previewWorker } from './lib/plugin-fixtures.ts'
import { buildLiteWiki } from './lib/build-lite-wiki.ts'

// 覆盖实际交付的 HTML：压缩模块必须能由同一 HTML 中的编译器再次处理。
const build = await buildLiteWiki({ outputFileName: 'lite-wiki.runtime-test.html' })
const dom = new JSDOM(await fs.readFile(build.outputFile, 'utf8'))
const snapshot = dom.window.document.querySelector('script[data-lite-wiki="store"]')?.textContent
assert.ok(snapshot)
const store = ResourceStore.fromSnapshot(JSON.parse(snapshot))
assert.equal(
  store.listResources().some((record) => /\/build\.(?:js|ts)$/.test(record.id)),
  false,
  'Build Host 入口不进入应用资源目录',
)
const compilerRecord = store.getResource(runtimeCompilerResourceId)
assert.ok(compilerRecord)
runtimeInitializationApi.clearRuntimeCompiler()
vm.runInThisContext(compilerRecord.content.data, { filename: runtimeCompilerResourceId })
const compiler = runtimeApi.readRuntimeCompiler()
const catalog = createStoreRuntimeCatalog(store)
const refreshBundle = store
  .listBundles()
  .find((bundle) => bundle.id === '$:/plugins/@lite-wiki/react-refresh-transform')
assert.equal(refreshBundle?.bundleType, 'plugin', 'React 刷新能力作为 Plugin Bundle 发布')
assert.ok(
  refreshBundle?.entries.every((entry) => entry.id.startsWith('$:/plugins/@lite-wiki/react-refresh-transform/')),
)
const transformRecord = catalog.read('$:/plugins/@lite-wiki/react-refresh-transform/transform.js')
assert.ok(transformRecord)
const transformLoader = createRuntimeModuleLoader(catalog, { runtimeCompiler: compiler })
const { instrumentReactRefresh } = (await transformLoader.import(
  transformRecord.id,
)) as unknown as typeof import('../plugins/react-refresh-transform/src/transform.ts')
const checked: string[] = []
const loader = createRuntimeModuleLoader(catalog, {
  runtimeCompiler: {
    parse: compiler.parse,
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
        compiled,
      )
      checked.push(options.filePath)
      return ''
    }
  }
})
loader.setModuleInstrumentation({
  transform(source, id) {
    if (id.startsWith('$:/dependencies/')) return source
    return instrumentReactRefresh(source, compiler.parse(source, { jsx: true, typescript: true }))
  },
  evaluated() {
    return false
  },
  afterUpdate() {
  },
})
try {
  for (const record of loader.catalog.list()) {
    if (
      ['application/javascript', 'text/javascript', 'text/typescript', 'text/tsx', 'text/jsx'].includes(
        record.content.mimeType,
      )
    ) {
      await loader.import(record.id)
    }
  }
  assert.ok(checked.includes('$:/plugins/@lite-wiki/workspace-ui/components/LayoutSidebar.js'))
  assert.ok(checked.includes('$:/plugins/@lite-wiki/workspace-ui/layout.js'))
  assert.ok(checked.length > 50)
  await testBuiltPreviewWorker('http:')
  await testBuiltPreviewWorker('file:')
  console.log(`HTML 内嵌编译器、刷新插桩与函数包装测试通过：检查 ${checked.length} 个实际构建模块。`)
} finally {
  await loader.dispose()
  await transformLoader.dispose()
  dom.window.close()
}

/** 在独立 realm 中执行真实 Worker 和 bootstrap，避免主进程的编译器掩盖初始化问题。 */
async function testBuiltPreviewWorker(protocol: 'http:' | 'file:'): Promise<void> {
  const sources = new Map<string, string>()
  const originalDescriptors = new Map(
    ['Blob', 'Worker', 'location'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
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
          id: 'Button.tsx',
          path: 'Button.tsx',
          title: 'Button',
          kind: 'component',
          contentType: 'text/tsx',
          source:
            'import classes from \'./Button.module.css\'\nexport default function Button() { return <button className={classes.root}>Worker</button> }'
        }
      ],
      currentEntity: {
        path: 'Worker 测试',
        title: 'Worker 测试',
        kind: 'document',
        contentType: 'text/mdx',
        source:
          'import Button from \'Button.tsx\' with { liteWiki: \'user-resource\' }\n\n# Worker 测试\n\n<Button />\n\n| 项目 | 状态 |\n| --- | --- |\n| MDX | 正常 |'
      },
      modules: [],
      styles: [{ path: 'Button.module.css', text: '.root { color: red; }', type: 'text/css' }],
      variables: [],
    }
    const result = await Promise.race([
      engine.compile(request),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`${protocol} Preview Worker 编译超时。`)), 5000)
      })
    ])
    assert.match(result.current.source, /react\/jsx-runtime/)
    assert.match(result.current.source, /table/)
    assert.deepEqual(result.current.dependencies, ['Button.tsx'])
    assert.match(result.components['Button.tsx'].source, /react\/jsx-runtime/)
    assert.ok(result.styles['Button.module.css'])
    const cached = await engine.compile(request)
    assert.ok(cached.cache.hits >= 3)
    assert.equal(importedScripts.length, protocol === 'http:' ? 3 : 0)
    console.log(`${protocol} 构建产物 Worker 的独立初始化、MDX、TSX、CSS Module 和缓存测试通过。`)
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
