import { type DependencyResourceBundle, type PluginResourceBundle, type Resource, ResourceStore } from '@lite-wiki/core'
import { expect, test } from 'vitest'
import type { PreviewCompileResult, PreviewRequest } from './compiler.ts'
import { createPreviewEngine } from './engine.ts'
import type { PreviewWorkerRequest } from './worker-protocol.ts'

const request: PreviewRequest = {
  entry: { id: '$:/content/test.js', provider: 'test-provider' },
  snapshots: { 'test-provider': { data: 'draft' } },
  hostModules: []
}
const firstResult: PreviewCompileResult = {
  cache: { hits: 0, misses: 1 },
  current: request.entry.id,
  modules: { [request.entry.id]: { id: request.entry.id, source: 'export default 1', dependencies: [] } },
  previewSource: null
}

test('Worker 资源目录初始化', testWorkerResourceCatalog)
test('Worker 热更新、元数据变更与取消', testWorkerHotUpdate)

async function testWorkerResourceCatalog(): Promise<void> {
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
  const sharedChunkId = '$:/dependencies/_chunks/shared.js'
  const unusedDependency: DependencyResourceBundle = {
    id: '$:/dependencies/browser-only',
    bundleType: 'dependency',
    title: 'browser-only',
    version: 'test',
    moduleAliases: { 'browser-only': '$:/dependencies/browser-only.js' },
    entries: [module('$:/dependencies/browser-only.js', 'export default 0')]
  }
  const compilerProviderId = '$:/plugins/@lite-wiki/mdx/content-modules.js'
  const compilerSource = 'export const compile = () => import("dep");'
  const dependencySource = `export * from "${sharedChunkId}";`
  const mdxPlugin: PluginResourceBundle = {
    id: '$:/plugins/@lite-wiki/mdx',
    bundleType: 'plugin',
    enabled: true,
    title: '@lite-wiki/mdx',
    manifest: {
      id: '@lite-wiki/mdx',
      version: 'test',
      entry: '$:/plugins/@lite-wiki/mdx/index.js',
      pluginDependencies: [],
      contentModules: compilerProviderId
    },
    entries: [module('$:/plugins/@lite-wiki/mdx/index.js', ''), module(compilerProviderId, compilerSource)]
  }
  const resolverModuleId = '$:/plugins/@lite-wiki/wiki-domain/content-modules.js'
  const wikiDomainPlugin: PluginResourceBundle = {
    id: '$:/plugins/@lite-wiki/wiki-domain',
    bundleType: 'plugin',
    enabled: true,
    title: '@lite-wiki/wiki-domain',
    manifest: {
      id: '@lite-wiki/wiki-domain',
      version: 'test',
      entry: '$:/plugins/@lite-wiki/wiki-domain/index.js',
      pluginDependencies: [],
      contentModules: resolverModuleId
    },
    entries: [module('$:/plugins/@lite-wiki/wiki-domain/index.js', ''), module(resolverModuleId, 'resolver')]
  }
  const store = new ResourceStore([
    module('$:/plugins/@lite-wiki/preview/worker.js', ''),
    module('$:/plugins/@lite-wiki/preview/compiler.js', ''),
    module('$:/core/platform/compiler.js', ''),
    module('$:/core/browser.js', 'export default "browser"'),
    dependency,
    unusedDependency,
    module('$:/dependencies/dep.js', dependencySource, false),
    module(sharedChunkId, 'export const value = 1'),
    mdxPlugin,
    wikiDomainPlugin
  ])
  const controller = new AbortController()
  try {
    const engine = createPreviewEngine(store, { signal: controller.signal })
    expect(messages, '仅创建 Engine 不启动 Worker').toEqual([])
    const cancelled = expect(engine.compile(request)).rejects.toMatchObject({ name: 'PreviewCompileCancelledError' })
    const initialization = messages[0]
    expect(initialization?.type).toBe('initialize')
    if (initialization?.type !== 'initialize') throw new Error('Worker 未收到初始化消息。')
    expect(initialization.moduleAliases).toStrictEqual(dependency.moduleAliases)
    // 只发送实际可达的别名与资源；读取共享依赖的生效覆盖版本。
    expect(initialization.records).toContainEqual({
      id: '$:/dependencies/dep.js',
      content: { mimeType: 'application/javascript', data: dependencySource }
    })
    expect(initialization.records).toContainEqual({
      id: '$:/plugins/@lite-wiki/preview/compiler.js',
      content: { mimeType: 'application/javascript', data: '' }
    })
    expect(initialization.records).toContainEqual({
      id: compilerProviderId,
      content: { mimeType: 'application/javascript', data: compilerSource }
    })
    expect(initialization.records).toContainEqual({
      id: resolverModuleId,
      content: { mimeType: 'application/javascript', data: 'resolver' }
    })
    expect(initialization.records.map((record) => record.id).sort()).toStrictEqual(
      [
        '$:/dependencies/dep.js',
        sharedChunkId,
        compilerProviderId,
        '$:/plugins/@lite-wiki/preview/compiler.js',
        resolverModuleId
      ].sort()
    )
    controller.abort()
    await cancelled
    expect(terminated).toBe(true)
  } finally {
    controller.abort()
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
  const provider = request.entry.provider
  const initialProviderId = `$:/plugins/${provider}/content-modules.js`
  const nextProviderId = `$:/plugins/${provider}/next-content-modules.js`
  const entry = `$:/plugins/${provider}/index.js`
  const bundle: PluginResourceBundle = {
    id: `$:/plugins/${provider}`,
    bundleType: 'plugin',
    enabled: false,
    title: provider,
    manifest: { id: provider, version: 'test', entry, pluginDependencies: [], contentModules: initialProviderId },
    entries: [resource(entry), resource(initialProviderId, `import '${depId}'`), resource(nextProviderId)]
  }
  const store = new ResourceStore([
    resource('$:/plugins/@lite-wiki/preview/worker.js'),
    resource('$:/plugins/@lite-wiki/preview/compiler.js'),
    resource('$:/core/platform/compiler.js'),
    resource(depId, 'original'),
    bundle
  ])
  const controller = new AbortController()
  const engine = createPreviewEngine(store, {
    signal: controller.signal
  })
  try {
    const pending = engine.compile(request)
    const oldWorker = TestWorker.instances[0]!
    const rejected = expect(pending).rejects.toThrow(/Preview compile cancelled/)
    store.writeResource(depId, { content: { mimeType: 'application/javascript', data: 'updated' }, fields: {} })
    await rejected
    const next = engine.compile(request)
    const worker = TestWorker.instances[1]!
    expect(oldWorker.terminated).toBe(true)
    const initialize = worker.messages[0]
    expect(initialize.type).toBe('initialize')
    if (initialize.type === 'initialize')
      expect(initialize.records.find(({ id }) => id === depId)?.content.data).toBe('updated')
    const compile = worker.messages[1]
    if (compile.type !== 'compile') throw new Error('Worker 缺少编译请求。')
    expect(compile.request).toMatchObject({ ...request, contentModules: { [provider]: initialProviderId } })
    worker.dispatchEvent(
      new MessageEvent('message', { data: { type: 'compiled', requestId: compile.requestId, result: firstResult } })
    )
    expect(await next).toBe(firstResult)
    store.writeResource(depId, {
      content: { mimeType: 'application/javascript', data: 'updated' },
      fields: { title: 'metadata' }
    })
    store.writeResource('$:/dependencies/browser-only.js', {
      content: { mimeType: 'application/javascript', data: 'export default 0' },
      fields: {}
    })
    const metadataRequest = engine.compile(request)
    expect(TestWorker.instances.length, '元数据和不可达资源变更不会重新创建 Worker').toBe(2)
    const metadataCompile = worker.messages.at(-1)!
    if (metadataCompile.type !== 'compile') throw new Error('Worker 缺少编译请求。')
    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'compiled', requestId: metadataCompile.requestId, result: firstResult }
      })
    )
    await metadataRequest

    const requestController = new AbortController()
    const cancelledRequest = engine.compile(request, { signal: requestController.signal })
    const cancelled = expect(cancelledRequest).rejects.toMatchObject({ name: 'PreviewCompileCancelledError' })
    requestController.abort()
    expect(worker.messages.at(-1)).toMatchObject({ type: 'cancel' })
    expect(worker.terminated).toBe(false)
    await cancelled

    const previous = engine.compile(request)
    const replaced = expect(previous).rejects.toMatchObject({ name: 'PreviewCompileCancelledError' })
    store.writeBundle(bundle.id, { ...bundle, manifest: { ...bundle.manifest, contentModules: nextProviderId } })
    await replaced
    const pendingAtStop = engine.compile(request)
    const replacementWorker = TestWorker.instances[2]!
    expect(worker.terminated).toBe(true)
    expect(replacementWorker.messages[0]).toMatchObject({
      type: 'initialize',
      records: expect.arrayContaining([expect.objectContaining({ id: nextProviderId })])
    })
    expect(replacementWorker.messages[1]).toMatchObject({
      type: 'compile',
      request: { contentModules: { [provider]: nextProviderId } }
    })
    const cancelledAtStop = expect(pendingAtStop).rejects.toMatchObject({ name: 'PreviewCompileCancelledError' })
    controller.abort()
    expect(replacementWorker.terminated).toBe(true)
    await cancelledAtStop
    await expect(engine.compile(request)).rejects.toMatchObject({ name: 'PreviewCompileCancelledError' })
  } finally {
    controller.abort()
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker)
    else Reflect.deleteProperty(globalThis, 'Worker')
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation)
    else Reflect.deleteProperty(globalThis, 'location')
  }
}
