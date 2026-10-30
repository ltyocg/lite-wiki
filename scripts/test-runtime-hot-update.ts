import { ResourceStore } from '@lite-wiki/core'
import { connectRuntimeResourceStore } from '../packages/core/src/hot-reload.ts'
import { createRecordCatalog, createRuntimeModuleLoader, type ModuleResource, runtimeApi } from '@lite-wiki/runtime'
import '../packages/core/src/compiler.ts'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'
import assert from 'node:assert/strict'

const compiler = runtimeApi.readRuntimeCompiler()
const resource = (id: string, data: string, mimeType = 'application/javascript'): ModuleResource => ({
  id,
  content: { mimeType, data },
})
const makeLoader = (records: ModuleResource[], moduleAliases?: Record<string, string>) =>
  createRuntimeModuleLoader(createRecordCatalog(records, { moduleAliases }), { runtimeCompiler: compiler })

await testStoreUpdates()
await testAcceptBoundaries()
await testModuleInstrumentation()
await testScopedInstrumentation()
await testSelfAcceptanceAndRecovery()
await testDynamicImportsAndCycles()
await testQueuedUpdatesAndDisposal()
await testCompilerReplacement()
await testFailedExecutionCleanup()
console.log('Runtime 热更新的资源同步、依赖传播、accept/dispose、失败修复、循环和串行更新测试通过。')

async function testStoreUpdates() {
  const dep = resource('$:/dependencies/dep.js', 'export default 1')
  const other = resource('$:/dependencies/other.js', 'export default 8')
  const entry = resource('$:/core/entry.js', 'import value from \'dep\'; export default value * 2')
  const bundle = {
    id: '$:/dependencies/dep',
    bundleType: 'dependency',
    title: 'dep',
    version: 'test',
    moduleAliases: { dep: dep.id },
    entries: [dep, other].map((entry) => ({ ...entry, fields: {}, readonly: true })),
  }
  const store = new ResourceStore([bundle, { ...entry, fields: {} }])
  const loader = makeLoader([entry, dep, other], bundle.moduleAliases)
  const connection = connectRuntimeResourceStore(store, loader)
  const events: string[] = []
  loader.subscribe((event) => {
    events.push(event.phase)
  })
  try {
    assert.equal((await loader.import(entry.id)).default, 2)
    store.writeResource(dep.id, {
      content: { mimeType: 'application/javascript', data: 'export default 3' },
      fields: {},
    })
    await connection.whenIdle()
    assert.equal((await loader.import(entry.id)).default, 6)
    assert.deepEqual(events, ['before', 'reload', 'after'])
    store.deleteResource(dep.id)
    await connection.whenIdle()
    assert.equal((await loader.import(entry.id)).default, 2, '删除覆盖后立即使用原始依赖')
    const count = events.length
    store.writeResource(entry.id, { content: entry.content, fields: { title: '仅元数据变化' } })
    await connection.whenIdle()
    assert.equal(events.length, count)
    store.writeBundle(bundle.id, { ...bundle, moduleAliases: { dep: other.id } })
    await connection.whenIdle()
    assert.equal((await loader.import(entry.id)).default, 16, '别名变化不需要源码同时变化')
  } finally {
    connection.dispose()
    await loader.dispose()
  }
}

async function testAcceptBoundaries() {
  const dep = resource('$:/core/dep.js', 'export default 1')
  const entry = resource(
    '$:/core/entry.js',
    `
    import value from './dep.js'
    export let current = value
    import.meta.hot.accept('./dep.js', (module) => { current = module?.default })
  `
  )
  const sibling = resource('$:/core/sibling.js', 'import value from \'./dep.js\'; export default value + 10')
  const loader = makeLoader([dep, entry, sibling])
  try {
    const accepted = await loader.import(entry.id)
    const first = await loader.update(createRecordCatalog([resource(dep.id, 'export default 2'), entry, sibling]))
    assert.deepEqual(first.invalidated, [dep.id])
    assert.deepEqual(first.unaccepted, [])
    assert.equal(accepted.current, 2)
    assert.equal(await loader.import(entry.id), accepted)
    await loader.import(sibling.id)
    const second = await loader.update(createRecordCatalog([resource(dep.id, 'export default 3'), entry, sibling]))
    assert.deepEqual(second.unaccepted, [sibling.id], '所有使用路径都必须到达更新边界')
    assert.equal(accepted.current, 3)
    assert.equal((await loader.import(sibling.id)).default, 13)
    const removed = await loader.update(createRecordCatalog([entry]))
    assert.ok(removed.changed.includes(dep.id))
    assert.equal(accepted.current, undefined)
  } finally {
    await loader.dispose()
  }
}

async function testModuleInstrumentation() {
  const view = resource('$:/core/view.ts', 'export const render = () => pluginLabel + "before"', 'text/typescript')
  const entry = resource(
    '$:/core/view-consumer.ts',
    'import {render} from "./view.ts"; export default render',
    'text/typescript',
  )
  const loader = makeLoader([view, entry])
  let latestView: Record<string, unknown> = {}
  let output: unknown
  loader.setModuleInstrumentation({
    transform(source, id) {
      return id === view.id ? `const pluginLabel = "view:";\n${source}` : source
    },
    evaluated(id, exports) {
      if (id !== view.id) return false
      latestView = exports
      return typeof exports.render === 'function'
    },
    afterUpdate() {
      if (typeof latestView.render === 'function') output = latestView.render()
    }
  })
  try {
    const consumer = await loader.import(entry.id)
    assert.equal((consumer.default as () => string)(), 'view:before', '插件通过通用源码转换注入自己的执行上下文')
    const updated = resource(view.id, view.content.data.replace('before', 'after'), 'text/typescript')
    const first = await loader.update(createRecordCatalog([updated, entry]))
    assert.deepEqual(first.unaccepted, [], '插件定义的自动更新边界可停止依赖传播')
    assert.equal(await loader.import(entry.id), consumer)
    assert.equal(output, 'view:after', '插件在模块执行后应用新导出')
    const changed = resource(view.id, 'export const render = 1', 'text/typescript')
    const second = await loader.update(createRecordCatalog([changed, entry]))
    assert.deepEqual(second.unaccepted, [entry.id], '插件的自动边界失效后继续传播')
    assert.equal((await loader.import(entry.id)).default, 1)
  } finally {
    await loader.dispose()
  }
}

async function testSelfAcceptanceAndRecovery() {
  const key = '__liteWikiHotTest'
  const globals = globalThis as unknown as Record<string, unknown>
  const log: unknown[] = []
  globals[key] = log
  const source = (version: number) => `
    const log = globalThis.${key}
    import.meta.hot.data.loads = (import.meta.hot.data.loads ?? 0) + 1
    export const loads = import.meta.hot.data.loads
    export const version = ${version}
    export const signal = import.meta.hot.signal
    export const url = \`${'${import.meta.url}'}\`
    export const literal = 'import.meta.hot'
    export const pattern = /import.meta.hot/.source
    import.meta.hot.accept((module) => log.push(['accept', module?.version]))
    import.meta.hot.dispose(async (data) => { await Promise.resolve(); log.push(['dispose', data.loads]) })
  `
  const id = '$:/core/self.js'
  const loader = makeLoader([resource(id, source(1))])
  try {
    const first = await loader.import(id)
    assert.equal(first.url, id)
    assert.equal(first.literal, 'import.meta.hot')
    assert.equal(first.pattern, 'import.meta.hot')
    const update = await loader.update(createRecordCatalog([resource(id, source(2))]))
    assert.deepEqual(update.unaccepted, [])
    assert.equal((first.signal as AbortSignal).aborted, true)
    assert.equal((await loader.import(id)).loads, 2)
    assert.deepEqual(log, [
      ['dispose', 1],
      ['accept', 2],
    ])
    await assert.rejects(
      loader.update(createRecordCatalog([resource(id, 'export const broken = ;')])),
      /Failed to compile/,
    )
    await loader.update(createRecordCatalog([resource(id, source(3))]))
    assert.equal((await loader.import(id)).version, 3)
    assert.deepEqual(log.at(-1), ['accept', 3], '修复后仍能通知原更新边界')
  } finally {
    await loader.dispose()
    delete globals[key]
  }
}

async function testScopedInstrumentation() {
  const view = resource('$:/core/scoped-view.js', 'export default () => "v1"')
  const entry = resource('$:/core/scoped-entry.js', 'import render from "./scoped-view.js"; export default render')
  const manual = resource(
    '$:/core/scoped-manual.js',
    'export const accept = () => import.meta.hot.accept(); export default 1',
  )
  const loader = makeLoader([view, entry, manual])
  const first = new AbortController()
  const second = new AbortController()
  const aborted = new AbortController()
  aborted.abort()
  let refreshes = 0
  const adapter = () => ({
    transform(source: string) {
      return source.replace('"v2"', '"scoped:v2"')
    },
    evaluated(id: string) {
      return id === view.id || id === manual.id
    },
    afterUpdate() {
      refreshes++
    }
  })
  loader.setModuleInstrumentation(adapter(), { signal: first.signal })
  try {
    await loader.import(entry.id)
    const manualModule = await loader.import(manual.id)
    ;(manualModule.accept as () => void)()
    loader.setModuleInstrumentation(adapter(), { signal: second.signal })
    loader.setModuleInstrumentation(
      {
        transform() {
          throw new Error('aborted adapter must not run')
        },
        evaluated() {
          return false
        },
        afterUpdate() {
        },
      },
      { signal: aborted.signal },
    )
    first.abort()
    const v2 = resource(view.id, 'export default () => "v2"')
    const updated = await loader.update(createRecordCatalog([v2, entry, manual]))
    assert.deepEqual(updated.unaccepted, [], '旧插件停止和已停止的插件都不会撤销新插件的插桩')
    assert.equal(refreshes, 1)
    second.abort()
    const v3 = resource(view.id, 'export default () => "v3"')
    const detached = await loader.update(createRecordCatalog([v3, entry, manual]))
    assert.deepEqual(detached.unaccepted, [entry.id], '插件停止会撤销已加载模块的自动边界')
    assert.equal(((await loader.import(entry.id)).default as () => string)(), 'v3')
    assert.equal(refreshes, 1, '插件停止后不再执行插桩的更新回调')
    const nextManual = resource(manual.id, 'import.meta.hot.accept(); export default 2')
    const explicit = await loader.update(createRecordCatalog([v3, entry, nextManual]))
    assert.deepEqual(explicit.unaccepted, [], '撤销自动边界不会撤销模块显式 accept')
  } finally {
    await loader.dispose()
    first.abort()
    second.abort()
  }
}

async function testDynamicImportsAndCycles() {
  const a = resource('$:/core/a.js', 'import { b } from \'./b.js\'; export const a = 1; export const value = b')
  const b = resource('$:/core/b.js', 'import { a } from \'./a.js\'; export const b = 2; export const value = a')
  const entry = resource('$:/core/lazy.js', 'export const read = (name) => import(`./${name}.js`)')
  const loader = makeLoader([a, b, entry])
  try {
    const lazy = await loader.import(entry.id)
    await (lazy.read as (id: string) => Promise<unknown>)('a')
    const update = await loader.update(
      createRecordCatalog([a, resource(b.id, b.content.data.replace('b = 2', 'b = 4')), entry]),
    )
    assert.ok(update.invalidated.includes(a.id))
    assert.ok(update.invalidated.includes(entry.id), '运行过的动态导入参与更新传播')
    const result = (await (await loader.import(entry.id)).read) as (id: string) => Promise<{ value: number }>
    assert.equal((await result('a')).value, 4)
  } finally {
    await loader.dispose()
  }
}

async function testQueuedUpdatesAndDisposal() {
  const id = '$:/core/queue.js'
  const loader = makeLoader([resource(id, 'export default 1')])
  const values: unknown[] = []
  loader.subscribe(async (event) => {
    if (event.phase === 'after') {
      await Promise.resolve()
      values.push((await loader.import(id)).default)
    }
  })
  await loader.import(id)
  await Promise.all([
    loader.update(createRecordCatalog([resource(id, 'export default 2')])),
    loader.update(createRecordCatalog([resource(id, 'export default 3')])),
  ])
  assert.deepEqual(values, [2, 3])
  const url = loader.createResourceUrl(id)
  await loader.update(createRecordCatalog([resource(id, 'export default 4')]))
  assert.notEqual(loader.createResourceUrl(id), url)
  await loader.dispose()
  await assert.rejects(loader.import(id), /disposed/)
  await assert.rejects(loader.update(createRecordCatalog([])), /disposed/)
}

async function testCompilerReplacement() {
  const originalBlob = Blob
  const originalCreateUrl = URL.createObjectURL
  const originalRevokeUrl = URL.revokeObjectURL
  Object.defineProperty(globalThis, 'Blob', {
    configurable: true,
    value: class {
      source: string

      constructor(parts: string[]) {
        this.source = parts.join('')
      }
    }
  })
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: (blob: { source: string }) => `data:application/javascript,${encodeURIComponent(blob.source)}`,
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: () => {
    },
  })
  const compilerId = '$:/core/compiler.js'
  const id = '$:/core/compiler-consumer.js'
  const consumer = resource(id, 'export default 1')
  const source = (value: number) => `
    const runtime = globalThis[Symbol.for('lite-wiki.runtime')]
    runtime.publishRuntimeCompiler({ parse() { return { tokens: [], scopes: [] } }, transform(source) {
      return source.replace('export default 1', 'module.exports.default = ${value}')
    } })
  `
  const loader = createRuntimeModuleLoader(createRecordCatalog([resource(compilerId, source(1)), consumer]))
  try {
    assert.equal((await loader.import(id)).default, 1)
    await loader.update(createRecordCatalog([resource(compilerId, source(2)), consumer]))
    assert.equal((await loader.import(id)).default, 2, '编译器变更会重新编译已经加载的模块')
    await assert.rejects(
      loader.update(createRecordCatalog([resource(compilerId, 'throw new Error(\'compiler failed\')'), consumer])),
      /Failed to load/,
    )
    await loader.update(createRecordCatalog([resource(compilerId, source(3)), consumer]))
    assert.equal((await loader.import(id)).default, 3, '编译器修复后重建之前失败的入口')
  } finally {
    await loader.dispose()
    runtimeInitializationApi.clearRuntimeCompiler()
    runtimeApi.publishRuntimeCompiler(compiler)
    Object.defineProperty(globalThis, 'Blob', { configurable: true, value: originalBlob })
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreateUrl })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevokeUrl })
  }
}

async function testFailedExecutionCleanup() {
  const globals = globalThis as unknown as Record<string, unknown>
  const state = { cleaned: false }
  globals.__runtimeFailedCleanup = state
  const loader = makeLoader([
    resource(
      '$:/core/failed-cleanup.js',
      `
    import.meta.hot.dispose(async () => { await Promise.resolve(); globalThis.__runtimeFailedCleanup.cleaned = true })
    throw new Error('execution failed')
  `
    )
  ])
  try {
    await assert.rejects(loader.import('$:/core/failed-cleanup.js'), /execution failed/)
    assert.equal(state.cleaned, true, '部分执行失败也必须等待已登记的清理完成')
  } finally {
    await loader.dispose()
    delete globals.__runtimeFailedCleanup
  }
}
