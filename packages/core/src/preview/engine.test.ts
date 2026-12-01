import { type DependencyResourceBundle, type PluginResourceBundle, type Resource, ResourceStore } from '@lite-wiki/core'
import { cssModuleContentType } from '@lite-wiki/css-modules/api'
import { expect, test } from 'vitest'
import { compile as compileCssHandler } from '../../../../plugins/css-modules/src/css-handler.ts'
import { compile as compileMdxHandler } from '../../../../plugins/mdx/src/mdx-handler.ts'
import { compile as compileJsxHandler } from '../../../../plugins/react/src/jsx-handler.ts'
import { resolveDependency } from '../../../../plugins/wiki-domain/src/preview-dependency-resolver.ts'
import '../platform/compiler.ts'
import {
  compilePreviewRequest,
  createPreviewCompilerCache,
  type PreviewContentHandler,
  type PreviewDependencyResolver
} from './compiler.ts'
import { createPreviewEngine } from './engine.ts'
import type { PreviewWorkerRequest } from './worker.ts'

const contentHandlers = {
  [cssModuleContentType]: '$:/plugins/@lite-wiki/css-modules/css-handler.js',
  'text/jsx': '$:/plugins/@lite-wiki/react/jsx-handler.js',
  'text/markdown': '$:/plugins/@lite-wiki/mdx/mdx-handler.js',
  'text/mdx': '$:/plugins/@lite-wiki/mdx/mdx-handler.js',
  'text/tsx': '$:/plugins/@lite-wiki/react/jsx-handler.js'
} as const
const handlerModules: Record<string, PreviewContentHandler> = {
  '$:/plugins/@lite-wiki/css-modules/css-handler.js': { compile: compileCssHandler },
  '$:/plugins/@lite-wiki/mdx/mdx-handler.js': { compile: compileMdxHandler },
  '$:/plugins/@lite-wiki/react/jsx-handler.js': { compile: compileJsxHandler }
}
const loadContentHandler = (moduleId: string): PreviewContentHandler => {
  const handler = handlerModules[moduleId]
  if (!handler) throw new Error('测试缺少 handler 模块：' + moduleId)
  return handler
}
const dependencyResolverModuleId = '$:/plugins/@lite-wiki/wiki-domain/preview-dependency-resolver.js'
const loadDependencyResolver = (): PreviewDependencyResolver => ({ resolveDependency })

const cache = createPreviewCompilerCache()
const request = {
  contentHandlers,
  currentEntity: {
    contentType: 'text/mdx' as const,
    path: '测试',
    pool: 'documents' as const,
    source: "import Button from '$:/components/Button.tsx'\n\n# 测试\n\n<Button />",
    title: '测试'
  },
  dependencyResolver: dependencyResolverModuleId,
  hostModules: ['react', 'react/jsx-runtime', '@lite-wiki/mdx/components', '@lite-wiki/wiki-shell/link'],
  importResolvers: ['documents'],
  modules: [],
  pools: {
    components: [
      {
        contentType: 'text/tsx' as const,
        path: 'Button.tsx',
        pool: 'components' as const,
        source:
          "import classes from './Button.module.css'\nexport default function Button() { return <button className={classes.root}>Button</button> }",
        title: 'Button.tsx'
      }
    ],
    documents: [] as Array<{
      contentType: string
      path: string
      pool: 'documents'
      source: string
      title: string
    }>
  },
  styles: [
    {
      path: 'Button.module.css',
      text: '.root { color: red; }',
      type: cssModuleContentType
    }
  ]
}

const firstResult = await compilePreviewRequest(request, { cache, loadContentHandler, loadDependencyResolver })

test('预览编译、缓存和受控用户 API', async () => {
  expect(firstResult.current.source).toMatch(/react\/jsx-runtime/)
  expect(firstResult.pools.components?.['Button.tsx']?.dependencies[0]).toBe(undefined)
  expect(firstResult.styles['Button.module.css']).toBeTruthy()
  expect(firstResult.cache.misses >= 3).toBeTruthy()

  const secondResult = await compilePreviewRequest(request, { cache, loadContentHandler, loadDependencyResolver })
  expect(secondResult.cache.hits >= 3).toBeTruthy()
  expect(secondResult.current.cacheKey).toBe(firstResult.current.cacheKey)

  await expect(
    compilePreviewRequest(
      {
        ...request,
        currentEntity: {
          contentType: 'text/tsx',
          path: 'Broken.tsx',
          pool: 'components',
          source: '<div />',
          title: 'Broken'
        }
      },
      { loadContentHandler, loadDependencyResolver }
    )
  ).rejects.toMatchObject({ translationKey: '@lite-wiki/react:jsxDefaultExportRequiredMessage' })

  const userApiResult = await compilePreviewRequest(
    {
      ...request,
      pools: { components: [], documents: [] },
      styles: [],
      modules: [],
      currentEntity: {
        path: 'Navigation.tsx',
        contentType: 'text/tsx',
        pool: 'components',
        title: 'Navigation',
        source:
          "import { DocumentLink } from '@lite-wiki/wiki-shell/link'; export default function Navigation() { return <DocumentLink path='test'>go</DocumentLink> }"
      }
    },
    { loadContentHandler, loadDependencyResolver }
  )
  expect(userApiResult.current.source, '受控用户 API 不依赖生产或源码目标的模块文件后缀').toMatch(
    /@lite-wiki\/wiki-shell\/link/
  )
})

test('组件的预览参数可以单独导入组件及样式依赖', async () => {
  const result = await compilePreviewRequest(
    {
      ...request,
      currentEntity: {
        pool: 'components',
        path: 'Panel.tsx',
        title: 'Panel',
        contentType: 'text/tsx',
        source: 'export default function Panel({ children }) { return <section>{children}</section> }',
        previewSource: "import Button from './Button.tsx'; export default { props: { children: <Button /> } }"
      }
    },
    { loadContentHandler, loadDependencyResolver }
  )
  expect(result.previewSource).toContain('Button.tsx')
  expect(result.pools.components?.['Button.tsx']).toBeDefined()
  expect(result.styles['Button.module.css']).toBeDefined()
})

test('Worker 资源目录初始化', testWorkerResourceCatalog)
test('Worker 热更新、元数据变更与取消', testWorkerHotUpdate)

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
  const handlerModuleId = '$:/plugins/@lite-wiki/mdx/mdx-handler.js'
  const mdxPlugin: PluginResourceBundle = {
    id: '$:/plugins/@lite-wiki/mdx',
    bundleType: 'plugin',
    title: '@lite-wiki/mdx',
    manifest: {
      id: '@lite-wiki/mdx',
      version: 'test',
      entry: '$:/plugins/@lite-wiki/mdx/index.js',
      contentTypes: [
        { contentType: 'text/markdown', module: handlerModuleId },
        { contentType: 'text/mdx', module: handlerModuleId }
      ]
    },
    entries: [module('$:/plugins/@lite-wiki/mdx/index.js', ''), module(handlerModuleId, 'handler')]
  }
  const resolverModuleId = '$:/plugins/@lite-wiki/wiki-domain/preview-dependency-resolver.js'
  const wikiDomainPlugin: PluginResourceBundle = {
    id: '$:/plugins/@lite-wiki/wiki-domain',
    bundleType: 'plugin',
    title: '@lite-wiki/wiki-domain',
    manifest: {
      id: '@lite-wiki/wiki-domain',
      version: 'test',
      entry: '$:/plugins/@lite-wiki/wiki-domain/index.js',
      dependencyResolver: resolverModuleId
    },
    entries: [module('$:/plugins/@lite-wiki/wiki-domain/index.js', ''), module(resolverModuleId, 'resolver')]
  }
  const store = new ResourceStore([
    module('$:/core/preview/worker.js', ''),
    module('$:/core/preview/compiler.js', ''),
    module('$:/core/platform/compiler.js', ''),
    dependency,
    module('$:/dependencies/dep.js', 'shadow', false),
    mdxPlugin,
    wikiDomainPlugin
  ])
  try {
    const engine = createPreviewEngine(store)
    try {
      const initialization = messages[0]
      expect(initialization?.type).toBe('initialize')
      if (initialization?.type !== 'initialize') throw new Error('Worker 未收到初始化消息。')
      expect(initialization.moduleAliases).toStrictEqual(dependency.moduleAliases)
      // 依赖别名资源 + 底座 worker 模块 + 按 manifest 声明收集的 handler 与依赖解析模块；bootstrap 与 core 编译器不进 records。
      expect(initialization.records).toContainEqual({
        id: '$:/dependencies/dep.js',
        content: { mimeType: 'application/javascript', data: 'shadow' }
      })
      expect(initialization.records).toContainEqual({
        id: '$:/core/preview/compiler.js',
        content: { mimeType: 'application/javascript', data: '' }
      })
      expect(initialization.records).toContainEqual({
        id: handlerModuleId,
        content: { mimeType: 'application/javascript', data: 'handler' }
      })
      expect(initialization.records).toContainEqual({
        id: resolverModuleId,
        content: { mimeType: 'application/javascript', data: 'resolver' }
      })
      expect(initialization.records.map((record) => record.id).sort()).toStrictEqual(
        [
          '$:/dependencies/dep.js',
          '$:/plugins/@lite-wiki/mdx/mdx-handler.js',
          '$:/core/preview/compiler.js',
          resolverModuleId
        ].sort()
      )
    } finally {
      engine.dispose()
    }
    expect(terminated).toBe(true)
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
    resource('$:/core/preview/worker.js'),
    resource('$:/core/preview/compiler.js'),
    resource('$:/core/platform/compiler.js'),
    resource(depId, 'original')
  ])
  const controller = new AbortController()
  const engine = createPreviewEngine(store, {
    signal: controller.signal
  })
  try {
    const oldWorker = TestWorker.instances[0]!
    const pending = engine.compile(request)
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
    worker.dispatchEvent(
      new MessageEvent('message', { data: { type: 'compiled', requestId: compile.requestId, result: firstResult } })
    )
    expect(await next).toBe(firstResult)
    store.writeResource(depId, {
      content: { mimeType: 'application/javascript', data: 'updated' },
      fields: { title: 'metadata' }
    })
    const metadataRequest = engine.compile(request)
    expect(TestWorker.instances.length, '元数据变更不会重新创建 Worker').toBe(2)
    const metadataCompile = worker.messages.at(-1)!
    if (metadataCompile.type !== 'compile') throw new Error('Worker 缺少编译请求。')
    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'compiled', requestId: metadataCompile.requestId, result: firstResult }
      })
    )
    await metadataRequest
    controller.abort()
    expect(worker.terminated).toBe(true)
    await expect(engine.compile(request)).rejects.toThrow(/disposed/)
  } finally {
    engine.dispose()
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker)
    else Reflect.deleteProperty(globalThis, 'Worker')
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation)
    else Reflect.deleteProperty(globalThis, 'location')
  }
}
