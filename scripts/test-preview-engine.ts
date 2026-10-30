import { type DependencyResourceBundle, type Resource, ResourceStore } from '@lite-wiki/core'
import { compilePreviewRequest, createPreviewCompilerCache } from '@lite-wiki/preview/preview-compiler.ts'
import { createPreviewEngine } from '@lite-wiki/preview/preview-engine.ts'
import type { PreviewWorkerRequest } from '@lite-wiki/preview/preview-types.ts'
import '../packages/core/src/compiler.ts'
import assert from 'node:assert/strict'
import '@lite-wiki/preview/preview-compiler-vendor.ts'

const cache = createPreviewCompilerCache()
const request = {
  components: [
    {
      contentType: 'text/tsx' as const,
      id: 'Button.tsx',
      kind: 'component' as const,
      path: 'Button.tsx',
      source:
        "import classes from './Button.module.css'\nexport default function Button() { return <button className={classes.root}>Button</button> }",
      title: 'Button'
    }
  ],
  currentEntity: {
    contentType: 'text/mdx' as const,
    kind: 'document' as const,
    path: '测试',
    source: "import Button from 'Button.tsx' with { liteWiki: 'user-resource' }\n\n# 测试\n\n<Button />",
    title: '测试'
  },
  modules: [],
  styles: [
    {
      path: 'Button.module.css',
      text: '.root { color: red; }',
      type: 'text/css'
    }
  ],
  variables: []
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
        id: 'Broken.tsx',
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

testWorkerResourceCatalog()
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
    fields: { title: 'Metadata' },
  })
  const dependency: DependencyResourceBundle = {
    id: '$:/dependencies/dep',
    bundleType: 'dependency',
    title: 'dep',
    version: 'test',
    moduleAliases: { dep: '$:/dependencies/dep.js' },
    entries: [module('$:/dependencies/dep.js', 'original')],
  }
  const store = new ResourceStore([
    module('$:/plugins/@lite-wiki/preview/preview-worker.js', ''),
    module('$:/plugins/@lite-wiki/preview/preview-worker-dom-shim.js', ''),
    module('$:/plugins/@lite-wiki/preview/preview-compiler-vendor.js', ''),
    module('$:/core/compiler.js', ''),
    dependency,
    module('$:/dependencies/dep.js', 'shadow', false),
  ])
  try {
    const engine = createPreviewEngine(store)
    try {
      const initialization = messages[0]
      assert.equal(initialization?.type, 'initialize')
      if (initialization?.type !== 'initialize') throw new Error('Worker 未收到初始化消息。')
      assert.deepEqual(initialization.moduleAliases, dependency.moduleAliases)
      assert.deepEqual(initialization.records, [
        { id: '$:/dependencies/dep.js', content: { mimeType: 'application/javascript', data: 'shadow' } },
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
