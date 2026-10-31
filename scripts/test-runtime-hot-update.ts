import { ResourceStore } from '@lite-wiki/core'
import { createRecordCatalog, createRuntimeModuleLoader, type ModuleResource, runtimeApi } from '@lite-wiki/runtime'
import '../packages/core/src/compiler.ts'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'
import assert from 'node:assert/strict'
import { connectRuntimeResourceStore } from '../packages/core/src/hot-reload.ts'

const compiler = runtimeApi.readRuntimeCompiler()
const resource = (id: string, data: string, mimeType = 'application/javascript'): ModuleResource => ({
  id,
  content: { mimeType, data }
})
const makeLoader = (records: ModuleResource[], moduleAliases?: Record<string, string>) =>
  createRuntimeModuleLoader(createRecordCatalog(records, { moduleAliases }), { runtimeCompiler: compiler })

await testStoreUpdates()
await testAcceptBoundaries()
await testSelfAcceptanceAndRecovery()
await testDynamicImportsAndCycles()
await testQueuedUpdatesAndDisposal()
await testCompilerReplacement()
await testFailedExecutionCleanup()
console.log('Runtime 热更新的资源同步、依赖传播、accept/dispose、失败修复、循环和串行更新测试通过。')

async function testStoreUpdates() {
  const dep = resource('$:/dependencies/dep.js', 'export default 1')
  const other = resource('$:/dependencies/other.js', 'export default 8')
  const entry = resource('$:/core/entry.js', "import value from 'dep'; export default value * 2")
  const bundle = {
    id: '$:/dependencies/dep',
    bundleType: 'dependency',
    title: 'dep',
    version: 'test',
    moduleAliases: { dep: dep.id },
    entries: [dep, other].map((entry) => ({ ...entry, fields: {}, readonly: true }))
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
      fields: {}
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
  const sibling = resource('$:/core/sibling.js', "import value from './dep.js'; export default value + 10")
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
      ['accept', 2]
    ])
    await assert.rejects(
      loader.update(createRecordCatalog([resource(id, 'export const broken = ;')])),
      /Failed to compile/
    )
    await loader.update(createRecordCatalog([resource(id, source(3))]))
    assert.equal((await loader.import(id)).version, 3)
    assert.deepEqual(log.at(-1), ['accept', 3], '修复后仍能通知原更新边界')
  } finally {
    await loader.dispose()
    delete globals[key]
  }
}

async function testDynamicImportsAndCycles() {
  const a = resource('$:/core/a.js', "import { b } from './b.js'; export const a = 1; export const value = b")
  const b = resource('$:/core/b.js', "import { a } from './a.js'; export const b = 2; export const value = a")
  const entry = resource('$:/core/lazy.js', 'export const read = (name) => import(`./${name}.js`)')
  const loader = makeLoader([a, b, entry])
  try {
    const lazy = await loader.import(entry.id)
    await (lazy.read as (id: string) => Promise<unknown>)('a')
    const update = await loader.update(
      createRecordCatalog([a, resource(b.id, b.content.data.replace('b = 2', 'b = 4')), entry])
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
    loader.update(createRecordCatalog([resource(id, 'export default 3')]))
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
    value: (blob: { source: string }) => `data:application/javascript,${encodeURIComponent(blob.source)}`
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: () => {}
  })
  const compilerId = '$:/core/compiler.js'
  const id = '$:/core/compiler-consumer.js'
  const consumer = resource(id, 'export default 1')
  const source = (value: number) => `
    const runtime = globalThis[Symbol.for('lite-wiki.runtime')]
    runtime.publishRuntimeCompiler({ transform(source) {
      return source.replace('export default 1', 'module.exports.default = ${value}')
    } })
  `
  const loader = createRuntimeModuleLoader(createRecordCatalog([resource(compilerId, source(1)), consumer]))
  try {
    assert.equal((await loader.import(id)).default, 1)
    await loader.update(createRecordCatalog([resource(compilerId, source(2)), consumer]))
    assert.equal((await loader.import(id)).default, 2, '编译器变更会重新编译已经加载的模块')
    await assert.rejects(
      loader.update(createRecordCatalog([resource(compilerId, "throw new Error('compiler failed')"), consumer])),
      /Failed to load/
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
