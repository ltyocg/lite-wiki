import { type DependencyResourceBundle, type PluginResourceBundle, type Resource, ResourceStore } from '@lite-wiki/core'
import { expect, test } from 'vitest'
import { createWorkerExecutor } from './executor.ts'
import type { TaskRequest } from './protocol.ts'

const entry = '$:/example/task.js'
const request = { text: 'draft' }
const firstResult = { text: 'DRAFT' }

test('Worker 资源目录初始化', testWorkerResourceCatalog)
test('Worker 热更新、元数据变更与取消', testWorkerHotUpdate)

async function testWorkerResourceCatalog(): Promise<void> {
  const messages: TaskRequest[] = []
  let terminated = false

  class TestWorker extends EventTarget {
    postMessage(message: TaskRequest): void {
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
      activate: '$:/plugins/@lite-wiki/mdx/lifecycle.js',
      pluginDependencies: [],
      contentModules: compilerProviderId
    },
    entries: [module('$:/plugins/@lite-wiki/mdx/lifecycle.js', ''), module(compilerProviderId, compilerSource)]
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
      activate: '$:/plugins/@lite-wiki/wiki-domain/lifecycle.js',
      pluginDependencies: [],
      contentModules: resolverModuleId
    },
    entries: [module('$:/plugins/@lite-wiki/wiki-domain/lifecycle.js', ''), module(resolverModuleId, 'resolver')]
  }
  const store = new ResourceStore([
    module('$:/plugins/@lite-wiki/worker-executor/worker.js', ''),
    module(entry, ''),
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
    const engine = createWorkerExecutor(
      store,
      () => ({ entry, modules: [compilerProviderId, resolverModuleId], aliases: dependency.moduleAliases! }),
      controller.signal
    )
    expect(messages, '仅创建 Engine 不启动 Worker').toEqual([])
    const cancelled = expect(engine.run(request, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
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
      id: entry,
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
      ['$:/dependencies/dep.js', sharedChunkId, compilerProviderId, entry, resolverModuleId].sort()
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
    messages: TaskRequest[] = []
    terminated = false

    constructor() {
      super()
      TestWorker.instances.push(this)
    }

    postMessage(message: TaskRequest) {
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
  const provider = 'example'
  const initialProviderId = `$:/plugins/${provider}/content-modules.js`
  const nextProviderId = `$:/plugins/${provider}/next-content-modules.js`
  const providerEntry = `$:/plugins/${provider}/lifecycle.js`
  const bundle: PluginResourceBundle = {
    id: `$:/plugins/${provider}`,
    bundleType: 'plugin',
    enabled: false,
    title: provider,
    manifest: {
      id: provider,
      version: 'test',
      activate: providerEntry,
      pluginDependencies: [],
      contentModules: initialProviderId
    },
    entries: [resource(providerEntry), resource(initialProviderId, `import '${depId}'`), resource(nextProviderId)]
  }
  const store = new ResourceStore([
    resource('$:/plugins/@lite-wiki/worker-executor/worker.js'),
    resource(entry),
    resource('$:/core/platform/compiler.js'),
    resource(depId, 'original'),
    bundle
  ])
  const controller = new AbortController()
  const engine = createWorkerExecutor(
    store,
    () => ({
      entry,
      modules: [(store.getBundle(bundle.id) as PluginResourceBundle).manifest.contentModules!],
      aliases: {}
    }),
    controller.signal
  )
  try {
    const pending = engine.run(request, controller.signal)
    const oldWorker = TestWorker.instances[0]!
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    store.writeResource(depId, { content: { mimeType: 'application/javascript', data: 'updated' }, fields: {} })
    await rejected
    const next = engine.run(request, controller.signal)
    const worker = TestWorker.instances[1]!
    expect(oldWorker.terminated).toBe(true)
    const initialize = worker.messages[0]
    expect(initialize.type).toBe('initialize')
    if (initialize.type === 'initialize')
      expect(initialize.records.find(({ id }) => id === depId)?.content.data).toBe('updated')
    const compile = worker.messages[1]
    if (compile.type !== 'run') throw new Error('Worker 缺少编译请求。')
    expect(compile.input).toEqual(request)
    worker.dispatchEvent(
      new MessageEvent('message', { data: { type: 'result', requestId: compile.requestId, result: firstResult } })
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
    const metadataRequest = engine.run(request, controller.signal)
    expect(TestWorker.instances.length, '元数据和不可达资源变更不会重新创建 Worker').toBe(2)
    const metadataCompile = worker.messages.at(-1)!
    if (metadataCompile.type !== 'run') throw new Error('Worker 缺少编译请求。')
    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'result', requestId: metadataCompile.requestId, result: firstResult }
      })
    )
    await metadataRequest

    const requestController = new AbortController()
    const cancelledRequest = engine.run(request, requestController.signal)
    const cancelled = expect(cancelledRequest).rejects.toMatchObject({ name: 'AbortError' })
    requestController.abort()
    expect(worker.messages.at(-1)).toMatchObject({ type: 'cancel' })
    expect(worker.terminated).toBe(false)
    await cancelled

    const previous = engine.run(request, controller.signal)
    const replaced = expect(previous).rejects.toMatchObject({ name: 'AbortError' })
    store.writeBundle(bundle.id, { ...bundle, manifest: { ...bundle.manifest, contentModules: nextProviderId } })
    await replaced
    const pendingAtStop = engine.run(request, controller.signal)
    const replacementWorker = TestWorker.instances[2]!
    expect(worker.terminated).toBe(true)
    expect(replacementWorker.messages[0]).toMatchObject({
      type: 'initialize',
      records: expect.arrayContaining([expect.objectContaining({ id: nextProviderId })])
    })
    expect(replacementWorker.messages[1]).toMatchObject({
      type: 'run',
      input: request
    })
    const cancelledAtStop = expect(pendingAtStop).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort()
    expect(replacementWorker.terminated).toBe(true)
    await cancelledAtStop
    await expect(engine.run(request, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  } finally {
    controller.abort()
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker)
    else Reflect.deleteProperty(globalThis, 'Worker')
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation)
    else Reflect.deleteProperty(globalThis, 'location')
  }
}
