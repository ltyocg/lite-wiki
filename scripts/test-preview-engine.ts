import { type DependencyResourceBundle, type Resource, ResourceStore } from '@lite-wiki/core'
import assert from 'node:assert/strict'
import { compilePreviewRequest, createPreviewCompilerCache } from '../plugins/preview/src/preview-compiler.ts'
import { createPreviewEngine } from '../plugins/preview/src/preview-engine.ts'
import type { PreviewWorkerRequest } from '../plugins/preview/src/preview-types.ts'
import '../packages/core/src/compiler.ts'
import { packageManifest } from './lib/plugin-fixtures.ts'
import '../plugins/preview/src/preview-compiler-vendor.ts'

const cache = createPreviewCompilerCache()
const request = {
  components: [
    {
      contentType: 'text/tsx' as const,
      kind: 'component' as const,
      path: 'Button.tsx',
      source:
        "import classes from './Button.module.css'\nexport default function Button() { return <button className={classes.root}>Button</button> }",
      title: 'Button.tsx'
    }
  ],
  currentEntity: {
    contentType: 'text/mdx' as const,
    kind: 'document' as const,
    path: '测试',
    source: "import Button from 'Button.tsx' with { bundle: 'components' }\n\n# 测试\n\n<Button />",
    title: '测试'
  },
  documents: [] as Array<{
    contentType: 'text/markdown' | 'text/mdx'
    kind: 'document'
    path: string
    source: string
    title: string
  }>,
  modules: [],
  styles: [
    {
      path: 'Button.module.css',
      text: '.root { color: red; }',
      type: 'text/css'
    }
  ]
}

const firstResult = await compilePreviewRequest(request, { cache })
assert.match(firstResult.current.source, /react\/jsx-runtime/)
assert.equal(firstResult.components['Button.tsx']?.dependencies[0], undefined)
assert.ok(firstResult.styles['Button.module.css'])
assert.ok(firstResult.cache.misses >= 3)

const secondResult = await compilePreviewRequest(request, { cache })
assert.ok(secondResult.cache.hits >= 3)
assert.equal(secondResult.current.cacheKey, firstResult.current.cacheKey)

await assert.rejects(
  () =>
    compilePreviewRequest({
      ...request,
      currentEntity: {
        contentType: 'text/tsx',
        kind: 'component',
        path: 'Broken.tsx',
        source: '<div />',
        title: 'Broken'
      }
    }),
  (error: unknown) => {
    assert.equal((error as { code?: string }).code, 'jsx-default-export-required')
    return true
  }
)

const userApiResult = await compilePreviewRequest({
  ...request,
  components: [],
  styles: [],
  modules: [],
  currentEntity: {
    kind: 'component',
    path: 'Navigation.tsx',
    contentType: 'text/tsx',
    title: 'Navigation',
    source:
      "import { useOpenDocument } from '@lite-wiki/preview/user'; export default function Navigation() { const open = useOpenDocument(); return <button onClick={() => open('test')}>go</button> }"
  }
})
assert.match(
  userApiResult.current.source,
  /@lite-wiki\/preview\/user/,
  '受控用户 API 不依赖生产或源码目标的模块文件后缀'
)

testWorkerResourceCatalog()
await testWorkerHotUpdate()
console.log('预览 Worker 资源目录、编译、缓存和诊断测试通过。')

function testWorkerResourceCatalog(): void {
  const messages: PreviewWorkerRequest[] = []
  let terminated = false

  class TestWorker extends EventTarget {
    postMessage(message: PreviewWorkerRequest): void {
      messages.push(message)
    }

    terminate(): void {
      terminated = true
    }
  }

  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: TestWorker })
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { protocol: 'file:' } })
  const module = (id: string, data: string, readonly = true): Resource => ({
    id,
    readonly,
    content: { mimeType: 'application/javascript', data },
    fields: { title: 'Metadata' }
  })
  const dependency: DependencyResourceBundle = {
    id: '$:/dependencies/dep',
    bundleType: 'dependency',
    title: 'dep',
    version: 'test',
    moduleAliases: { dep: '$:/dependencies/dep.js' },
    entries: [module('$:/dependencies/dep.js', 'original')]
  }
  const store = new ResourceStore([
    module('$:/plugins/@lite-wiki/preview/preview-worker.js', ''),
    module('$:/plugins/@lite-wiki/preview/preview-worker-dom-shim.js', ''),
    module('$:/plugins/@lite-wiki/preview/preview-compiler-vendor.js', ''),
    module('$:/core/compiler.js', ''),
    dependency,
    module('$:/dependencies/dep.js', 'shadow', false)
  ])
  try {
    const engine = createPreviewEngine(store, { worker: packageManifest('preview').workers[0] })
    try {
      const initialization = messages[0]
      assert.equal(initialization?.type, 'initialize')
      if (initialization?.type !== 'initialize') throw new Error('Worker 未收到初始化消息。')
      assert.deepEqual(initialization.moduleAliases, dependency.moduleAliases)
      assert.deepEqual(initialization.records, [
        { id: '$:/dependencies/dep.js', content: { mimeType: 'application/javascript', data: 'shadow' } }
      ])
    } finally {
      engine.dispose()
    }
    assert.equal(terminated, true)
  } finally {
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker)
    else Reflect.deleteProperty(globalThis, 'Worker')
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation)
    else Reflect.deleteProperty(globalThis, 'location')
  }
}

async function testWorkerHotUpdate(): Promise<void> {
  class TestWorker extends EventTarget {
    static instances: TestWorker[] = []
    messages: PreviewWorkerRequest[] = []
    terminated = false

    constructor() {
      super()
      TestWorker.instances.push(this)
    }

    postMessage(message: PreviewWorkerRequest) {
      this.messages.push(message)
    }

    terminate() {
      this.terminated = true
    }
  }

  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: TestWorker })
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { protocol: 'file:' } })
  const resource = (id: string, data = ''): Resource => ({
    id,
    content: { mimeType: 'application/javascript', data },
    fields: {}
  })
  const depId = '$:/dependencies/dep.js'
  const store = new ResourceStore([
    resource('$:/plugins/@lite-wiki/preview/preview-worker.js'),
    resource('$:/plugins/@lite-wiki/preview/preview-worker-dom-shim.js'),
    resource('$:/plugins/@lite-wiki/preview/preview-compiler-vendor.js'),
    resource('$:/core/compiler.js'),
    resource(depId, 'original')
  ])
  const controller = new AbortController()
  const engine = createPreviewEngine(store, {
    signal: controller.signal,
    worker: packageManifest('preview').workers[0]
  })
  try {
    const oldWorker = TestWorker.instances[0]!
    const pending = engine.compile(request)
    const rejected = assert.rejects(pending, /预览编译已取消/)
    store.writeResource(depId, { content: { mimeType: 'application/javascript', data: 'updated' }, fields: {} })
    await rejected
    const next = engine.compile(request)
    const worker = TestWorker.instances[1]!
    assert.equal(oldWorker.terminated, true)
    const initialize = worker.messages[0]
    assert.equal(initialize.type, 'initialize')
    if (initialize.type === 'initialize')
      assert.equal(initialize.records.find(({ id }) => id === depId)?.content.data, 'updated')
    const compile = worker.messages[1]
    if (compile.type !== 'compile') throw new Error('Worker 缺少编译请求。')
    worker.dispatchEvent(
      new MessageEvent('message', { data: { type: 'compiled', requestId: compile.requestId, result: firstResult } })
    )
    assert.equal(await next, firstResult)
    store.writeResource(depId, {
      content: { mimeType: 'application/javascript', data: 'updated' },
      fields: { title: 'metadata' }
    })
    const metadataRequest = engine.compile(request)
    assert.equal(TestWorker.instances.length, 2, '元数据变更不会重新创建 Worker')
    const metadataCompile = worker.messages.at(-1)!
    if (metadataCompile.type !== 'compile') throw new Error('Worker 缺少编译请求。')
    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'compiled', requestId: metadataCompile.requestId, result: firstResult }
      })
    )
    await metadataRequest
    controller.abort()
    assert.equal(worker.terminated, true)
    await assert.rejects(engine.compile(request), /disposed/)
  } finally {
    engine.dispose()
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker)
    else Reflect.deleteProperty(globalThis, 'Worker')
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation)
    else Reflect.deleteProperty(globalThis, 'location')
  }
}
