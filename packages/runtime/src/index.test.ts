import '../../core/src/platform/compiler.ts'
import { expect, test, vi } from 'vitest'
import { precompiledModuleMimeType, runtimeCompilerResourceId } from './bridge.ts'
import { getRuntimeInitializationApi } from './global.ts'
import {
  createRecordCatalog,
  createRecordCatalogFrom,
  getRuntimeApi,
  iterateRuntimeModuleRequests,
  type ModuleResource,
  prepareRuntimeModuleSource,
  type RecordCatalogCandidate,
  RuntimeModuleLoader
} from './index.ts'

const compiler = getRuntimeApi().readRuntimeCompiler()
const resource = (id: string, data: string, mimeType = 'application/javascript'): ModuleResource => ({
  id,
  content: { mimeType, data }
})
const makeLoader = (records: ModuleResource[], moduleAliases?: Record<string, string>) =>
  new RuntimeModuleLoader(createRecordCatalog(records, moduleAliases), { runtimeCompiler: compiler })

test('预编译与源码共用同一依赖图，只转译实际执行的源码，热更新可切换格式', async () => {
  const compiled = (id: string, source: string) =>
    resource(id, prepareRuntimeModuleSource(source, id, compiler), precompiledModuleMimeType)
  const entry = compiled(
    '$:/entry.js',
    `
    import value from 'dep'
    import note from './note.txt' with { type: 'text' }
    export default [value, note, import.meta.url]
    export const load = () => import('./lazy.ts')
  `
  )
  const dep = compiled('$:/dep.js', 'export default 1')
  const note = resource('$:/note.txt', 'hello', 'text/plain')
  const lazy = resource('$:/lazy.ts', 'const v: number = 3; export default v', 'text/typescript')
  const catalog = (current: ModuleResource) => createRecordCatalog([entry, current, note, lazy], { dep: dep.id })
  const transform = vi.fn(compiler.transform)
  const loader = new RuntimeModuleLoader(catalog(dep), { runtimeCompiler: { transform } })
  try {
    expect([...iterateRuntimeModuleRequests(entry)]).toEqual([
      { specifier: 'dep', attributes: {} },
      { specifier: './note.txt', attributes: { type: 'text' } },
      { specifier: './lazy.ts', attributes: {} }
    ])
    const first = await loader.import(entry.id)
    expect(first.default).toEqual([1, 'hello', entry.id])
    expect(transform).not.toHaveBeenCalled()
    expect(await (first.load as () => Promise<unknown>)()).toMatchObject({ default: 3 })
    const update = await loader.update(catalog(resource(dep.id, 'export default 2')))
    expect(update.invalidated).toContain(entry.id)
    expect((await loader.import(entry.id)).default).toEqual([2, 'hello', entry.id])
    await loader.update(catalog(dep))
    expect((await loader.import(entry.id)).default).toEqual(first.default)
    expect(transform.mock.calls.map(([, options]) => options.filePath)).toEqual([lazy.id, dep.id])
  } finally {
    await loader.close()
  }
})

test('只有显式标记的函数体跳过转译；语法错误不再按源码重试', async () => {
  const source = 'export default 1'
  const invalid = resource('invalid.js', source, precompiledModuleMimeType)
  const transform = vi.fn(compiler.transform)
  const loader = new RuntimeModuleLoader(createRecordCatalog([invalid]), { runtimeCompiler: { transform } })
  try {
    await expect(loader.import(invalid.id)).rejects.toThrow(SyntaxError)
    expect(transform).not.toHaveBeenCalled()
    await loader.update(createRecordCatalog([resource(invalid.id, source)]))
    expect((await loader.import(invalid.id)).default).toBe(1)
    expect(transform).toHaveBeenCalledTimes(1)
  } finally {
    await loader.close()
  }
})

test('无分号声明后的副作用导入和模板插值中的动态导入都保留 type', async () => {
  const id = '$:/main.js'
  const source = [
    'export const marker = true',
    'import "./info.txt" with { type: "text" }',
    'export { ok } from "./next.js"',
    'export default async () => `loaded:${(await import("./info.txt", { with: { type: "text" } })).default}`'
  ].join('\n')
  const loader = makeLoader([
    resource(id, source),
    resource('$:/info.txt', 'info', 'text/plain'),
    resource('$:/next.js', 'export const ok = true')
  ])
  try {
    const result = await loader.import(id)
    expect(result.ok).toBe(true)
    expect(await (result.default as () => Promise<string>)()).toBe('loaded:info')
  } finally {
    await loader.close()
  }
})

test('宿主管理的入口在热更新时只由宿主重新求值', async () => {
  const id = '$:/entry.js'
  const entry = (version: number) =>
    resource(
      id,
      `
    const hot = import.meta.hot
    hot.data.loads = (hot.data.loads ?? 0) + 1
    hot.accept(() => { hot.data.selfAccepted = true })
    export default hot.data
    export const version = ${version}
  `
    )
  const loader = makeLoader([entry(1)])
  try {
    const first = await loader.import(id, { reload: 'host' })
    await loader.import(id) // 普通调用不会改变入口的管理者。
    const update = await loader.update(createRecordCatalog([entry(2)]))
    expect(update.unaccepted).toStrictEqual([id])
    expect(first.default).toStrictEqual({ loads: 1 })
    expect(await loader.import(id)).toMatchObject({ version: 2, default: { loads: 2 } })
  } finally {
    await loader.close()
  }
})

test('createRecordCatalogFrom 生效选择、别名合并与 content 隔离', () => {
  const readonlyDep: RecordCatalogCandidate = {
    ...resource('$:/dependencies/dep.js', 'export default 1'),
    readonly: true
  }
  const writableDep: RecordCatalogCandidate = resource('$:/dependencies/dep.js', 'export default 2')
  const catalog = createRecordCatalogFrom(
    [readonlyDep, writableDep],
    [
      { moduleAliases: { dep: '$:/dependencies/dep.js' } },
      { moduleAliases: { dep: '$:/dependencies/dep.js', other: '$:/dependencies/dep.js' } }
    ]
  )
  expect(catalog.read('$:/dependencies/dep.js')?.content.data, '可写版本覆盖只读版本').toBe('export default 2')
  expect(Object.keys(catalog.read('$:/dependencies/dep.js')!).sort()).toStrictEqual(['content', 'id'])
  expect(catalog.resolve('other')?.id).toBe('$:/dependencies/dep.js')

  writableDep.content.data = 'mutated after preparation'
  expect(catalog.read('$:/dependencies/dep.js')?.content.data, 'content 浅拷贝隔离输入').toBe('export default 2')

  expect(() =>
    createRecordCatalogFrom(
      [],
      [{ moduleAliases: { dep: '$:/dependencies/a.js' } }, { moduleAliases: { dep: '$:/dependencies/b.js' } }]
    )
  ).toThrow(/Module alias conflict/)
})

test('临时作用域隔离本地模块并共享父加载器的模块实例', async () => {
  const loader = makeLoader(
    [resource('host.js', 'export default {}'), resource('local.js', 'export default "original"')],
    { host: 'host.js' }
  )
  const scope = loader.createScope(
    createRecordCatalog([
      resource('local.js', 'export default "compiled"'),
      resource('preview.js', 'export { default as shared } from "host"; export { default } from "./local.js"')
    ])
  )
  try {
    const preview = await scope.import('preview.js')
    expect(preview.default).toBe('compiled')
    expect(preview.shared).toBe((await loader.import('host.js')).default)
    expect((await loader.import('local.js')).default).toBe('original')
    await scope.close()
    expect((await loader.import('host.js')).default).toBe(preview.shared)
  } finally {
    await scope.close()
    await loader.close()
  }
})

test('模块加载、编译缓存、循环引用与动态导入', async () => {
  const originalBlob = globalThis.Blob
  const originalCreateObjectUrl = URL.createObjectURL
  const originalRevokeObjectUrl = URL.revokeObjectURL

  Object.defineProperty(globalThis, 'Blob', {
    configurable: true,
    value: class {
      constructor(parts: BlobPart[], options?: BlobPropertyBag) {
        this.source = parts.map(String).join('')
        this.mimeType = options?.type ?? ''
      }

      mimeType: string
      source: string
    }
  })
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value(blob: { mimeType: string; source: string }) {
      return `data:${blob.mimeType},${encodeURIComponent(blob.source)}`
    }
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value() {}
  })

  try {
    const records: ModuleResource[] = [
      createModuleRecord(
        '$:/core/entry.js',
        `import value from '$:/core/value.js'\nimport user from 'user-value' with { resolver: 'documents' }\nexport default value + user`
      ),
      createModuleRecord('$:/core/value.js', 'export default 2'),
      createModuleRecord('user-value', 'export default 3'),
      createModuleRecord(
        '$:/core/json-consumer.js',
        `import value from '$:/data.json' with { type: 'json' }\nexport default value.value`
      ),
      {
        id: '$:/data.json',
        content: { mimeType: 'application/json', data: '{"value": 1}' }
      },
      createModuleRecord('$:/core/dependency-consumer.js', `import value from 'dep'\nexport default value`),
      createModuleRecord('$:/dependencies/dep.js', 'export default 4'),
      createModuleRecord(
        '$:/core/cycle-a.js',
        `import { valueB } from '$:/core/cycle-b.js'\nexport const valueA = 'A'\nexport const fromB = valueB`
      ),
      createModuleRecord(
        '$:/core/cycle-b.js',
        `import { valueA } from '$:/core/cycle-a.js'\nexport const valueB = 'B'\nexport const fromA = valueA`
      ),
      createModuleRecord(
        '$:/core/dynamic-expression.js',
        `export default (resourceName) => import(resourceName, { with: { resolver: 'documents' } })`
      ),
      createModuleRecord(
        '$:/core/template-expression.js',
        'export default (resourceName) => import(`./${resourceName}.js`)'
      ),
      createModuleRecord('$:/core/lazy.js', 'export default 7'),
      createModuleRecord(
        '$:/core/minified-expression.js',
        'export default function () { return[1].find((value) => value) ?? null }'
      ),
      createModuleRecord('$:/core/import-method.js', 'export default (object) => object.import()'),
      createModuleRecord('$:/core/native-url-import.js', 'export default (url) => import(url)'),
      createModuleRecord(
        '$:/plugins/@lite-wiki/raw-ui/index.ts',
        `import { coreValue } from '@lite-wiki/core'\nimport { helperValue } from './helper.ts'\nexport default coreValue + helperValue`,
        'text/typescript'
      ),
      createModuleRecord('$:/plugins/@lite-wiki/raw-ui/helper.ts', 'export const helperValue = 3', 'text/typescript'),
      createModuleRecord('$:/core/index.js', 'export const coreValue = 2')
    ]
    const loader = new RuntimeModuleLoader(
      createRecordCatalog(records, {
        dep: '$:/dependencies/dep.js',
        '@lite-wiki/core': '$:/core/index.js'
      }),
      {
        runtimeCompiler: getRuntimeApi().readRuntimeCompiler()
      }
    )

    const entry = await loader.import('$:/core/entry.js')
    expect(entry.default).toBe(5)

    const json = await loader.import('$:/core/json-consumer.js')
    expect(json.default).toBe(1)

    const dependency = await loader.import('$:/core/dependency-consumer.js')
    expect(dependency.default).toBe(4)

    const cycleA = await loader.import('$:/core/cycle-a.js')
    const cycleB = await loader.import('$:/core/cycle-b.js')
    expect(cycleA.valueA).toBe('A')
    expect(cycleA.fromB).toBe('B')
    expect(cycleB.valueB).toBe('B')
    expect(cycleB.fromA).toBe(undefined)

    const dynamicExpression = await loader.import('$:/core/dynamic-expression.js')
    const dynamicResult = await (dynamicExpression.default as (resourceId: string) => Promise<{ default: number }>)(
      'user-value'
    )
    expect(dynamicResult.default).toBe(3)

    const templateExpression = await loader.import('$:/core/template-expression.js')
    const templateResult = await (templateExpression.default as (resourceId: string) => Promise<{ default: number }>)(
      'lazy'
    )
    expect(templateResult.default).toBe(7)

    const minifiedExpression = await loader.import('$:/core/minified-expression.js')
    expect((minifiedExpression.default as () => number)()).toBe(1)

    const method = await loader.import('$:/core/import-method.js')
    expect((method.default as (object: { import: () => number }) => number)({ import: () => 3 })).toBe(3)

    const nativeUrlImport = await loader.import('$:/core/native-url-import.js')
    const nativeUrlResult = await (nativeUrlImport.default as (url: string) => Promise<{ default: number }>)(
      'data:application/javascript,export default 9'
    )
    expect(nativeUrlResult.default).toBe(9)

    const rawSourcePlugin = await loader.import('$:/plugins/@lite-wiki/raw-ui/index.ts')
    expect(rawSourcePlugin.default).toBe(5)

    expect(await readResourceUrl(loader.createResourceUrl('$:/data.json'))).toBe('{"value": 1}')
    await loader.close()
  } finally {
    Object.defineProperty(globalThis, 'Blob', { configurable: true, value: originalBlob })
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreateObjectUrl })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevokeObjectUrl })
  }
})

test('模块缓存按资源和导入 type 隔离，静态和动态导入共享同一解释', async () => {
  const data = resource('$:/core/data.json', '{"value":1}', 'application/json')
  const note = resource('$:/core/note.txt', '  原文\n', 'text/plain')
  const entry = resource(
    '$:/core/entry.js',
    `
    import data from './data.json' with { type: 'json' }
    import raw from './data.json' with { type: 'text' }
    import note from './note.txt' with { type: 'text' }
    export { data, raw, note }
    export const read = (specifier, type) => import(specifier, type === undefined ? undefined : { with: { type } })
  `
  )
  const loader = makeLoader([data, note, entry], { data: data.id })
  try {
    const loaded = await loader.import(entry.id)
    const read = loaded.read as (specifier: string, type?: string) => Promise<{ default: unknown }>
    expect(loaded.data).toStrictEqual({ value: 1 })
    expect(loaded.raw).toBe(data.content.data)
    expect(loaded.note).toBe(note.content.data)
    expect((await read('data', 'json')).default).toBe(loaded.data)
    expect((await read(data.id, 'text')).default).toBe(loaded.raw)
    expect((await read('./note.txt', 'text/plain')).default).toBe(note.content.data)
    expect((await read('./entry.js', 'text')).default).toBe(entry.content.data)
    await expect(read('./data.json')).rejects.toThrow(/missing a supported import attribute/)
    await expect(read('./note.txt')).rejects.toThrow(/missing a supported import attribute/)
    await expect(read('./data.json', 'css')).rejects.toThrow(/not a CSS stylesheet/)
    await expect(read('./entry.js', 'json')).rejects.toThrow(/not JSON/)
    expect((await read(data.id, 'json')).default).toBe(loaded.data)
  } finally {
    await loader.close()
  }
})

test('热更新回调收到各自导入的资源解释结果', async () => {
  const data = resource('$:/core/data.json', '{"value":1}', 'application/json')
  const parsed = resource(
    '$:/core/parsed.js',
    `
    import initial from './data.json' with { type: 'json' }
    export let current = initial
    import.meta.hot.accept('./data.json', (module) => { current = module?.default })
  `
  )
  const raw = resource(
    '$:/core/raw.js',
    `
    export let current
    export const read = async () => {
      current = (await import('./data.json', { with: { type: 'text' } })).default
    }
    import.meta.hot.accept('./data.json', (module) => { current = module?.default })
  `
  )
  const both = resource(
    '$:/core/both.js',
    `
    import parsed from './data.json' with { type: 'json' }
    import raw from './data.json' with { type: 'text' }
    export default [parsed, raw]
    import.meta.hot.accept('./data.json', () => { throw new Error('ambiguous dependency') })
  `
  )
  const loader = makeLoader([data, parsed, raw, both])
  try {
    const parsedModule = await loader.import(parsed.id)
    const rawModule = await loader.import(raw.id)
    await loader.import(both.id)
    await (rawModule.read as () => Promise<void>)()
    expect(parsedModule.current).toStrictEqual({ value: 1 })
    expect(rawModule.current).toBe(data.content.data)

    const nextData = resource(data.id, '{"value":2}', 'application/json')
    const update = await loader.update(createRecordCatalog([nextData, parsed, raw, both]))
    expect(update.invalidated).toStrictEqual([data.id, both.id])
    expect(update.unaccepted, '同一说明符读取同一资源的不同解释时，继续传播失效').toStrictEqual([both.id])
    expect((await loader.import(both.id)).default).toStrictEqual([{ value: 2 }, nextData.content.data])
    expect(parsedModule.current).toStrictEqual({ value: 2 })
    expect(rawModule.current).toBe(nextData.content.data)
    expect(await loader.import(parsed.id)).toBe(parsedModule)
    expect(await loader.import(raw.id)).toBe(rawModule)
  } finally {
    await loader.close()
  }
})

// 样式表模块：with { type: 'css' } 把 text/css 资源当模块执行，由使用方以 adoptedStyleSheets 挂载。
test('accept 边界的更新传播', testAcceptBoundaries)
test('删除资源的遗留状态清理', testStaleModuleStatePruning)
test('自接受、失败修复与数据保留', testSelfAcceptanceAndRecovery)
test('动态导入与循环依赖的更新传播', testDynamicImportsAndCycles)
test('串行更新排队与 loader 释放', testQueuedUpdatesAndClose)
test('运行时编译器替换', testCompilerReplacement)
test('执行失败的清理', testFailedExecutionCleanup)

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
    expect(first.invalidated).toStrictEqual([dep.id])
    expect(first.unaccepted).toStrictEqual([])
    expect(accepted.current).toBe(2)
    expect(await loader.import(entry.id)).toBe(accepted)
    await loader.import(sibling.id)
    const second = await loader.update(createRecordCatalog([resource(dep.id, 'export default 3'), entry, sibling]))
    expect(second.unaccepted, '所有使用路径都必须到达更新边界').toStrictEqual([sibling.id])
    expect(accepted.current).toBe(3)
    expect((await loader.import(sibling.id)).default).toBe(13)
    const removed = await loader.update(createRecordCatalog([entry]))
    expect(removed.changed.includes(dep.id)).toBeTruthy()
    expect(accepted.current).toBe(undefined)
  } finally {
    await loader.close()
  }
}

async function testStaleModuleStatePruning() {
  const id = '$:/core/prune.js'
  const loader = makeLoader([resource(id, 'export default 1')])
  try {
    await loader.import(id)
    const removed = await loader.update(createRecordCatalog([]))
    expect(removed.unaccepted, '删除仍被引用的入口会报告未接收').toStrictEqual([id])
    const restored = await loader.update(createRecordCatalog([resource(id, 'export default 2')]))
    expect(restored.unaccepted, '删除后遗留的入口与失效边不再参与传播').toStrictEqual([])
    expect((await loader.import(id)).default).toBe(2)
  } finally {
    await loader.close()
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
    import.meta.hot.onDispose(async (data) => { await Promise.resolve(); log.push(['cleanup', data.loads]) })
  `
  const id = '$:/core/self.js'
  const loader = makeLoader([resource(id, source(1))])
  try {
    const first = await loader.import(id)
    expect(first.url).toBe(id)
    expect(first.literal).toBe('import.meta.hot')
    expect(first.pattern).toBe('import.meta.hot')
    const update = await loader.update(createRecordCatalog([resource(id, source(2))]))
    expect(update.unaccepted).toStrictEqual([])
    expect((first.signal as AbortSignal).aborted).toBe(true)
    expect((await loader.import(id)).loads).toBe(2)
    expect(log).toStrictEqual([
      ['cleanup', 1],
      ['accept', 2]
    ])
    await expect(loader.update(createRecordCatalog([resource(id, 'export const broken = ;')]))).rejects.toThrow(
      /Failed to compile/
    )
    await loader.update(createRecordCatalog([resource(id, source(3))]))
    expect((await loader.import(id)).version).toBe(3)
    expect(log.at(-1), '修复后仍能通知原更新边界').toStrictEqual(['accept', 3])
  } finally {
    await loader.close()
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
    expect(update.invalidated.includes(a.id)).toBeTruthy()
    expect(update.invalidated.includes(entry.id), '运行过的动态导入参与更新传播').toBeTruthy()
    const result = (await (await loader.import(entry.id)).read) as (id: string) => Promise<{ value: number }>
    expect((await result('a')).value).toBe(4)
  } finally {
    await loader.close()
  }
}

async function testQueuedUpdatesAndClose() {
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
  expect(values).toStrictEqual([2, 3])
  const url = loader.createResourceUrl(id)
  await loader.update(createRecordCatalog([resource(id, 'export default 4')]))
  expect(loader.createResourceUrl(id)).not.toBe(url)
  const closing = loader.close()
  expect(loader.close()).toBe(closing)
  await closing
  await expect(loader.import(id)).rejects.toThrow(/closed/)
  await expect(loader.update(createRecordCatalog([]))).rejects.toThrow(/closed/)
}

async function testCompilerReplacement() {
  getRuntimeInitializationApi().clear()
  const compilerId = runtimeCompilerResourceId
  const id = '$:/core/compiler-consumer.js'
  const consumer = resource(id, 'export default 1')
  const source = (value: number) => `
    const runtime = globalThis[Symbol.for('lite-wiki.runtime')]
    runtime.publishRuntimeCompiler({ transform(source) {
      return source.replace('export default 1', 'module.exports.default = ${value}')
    } })
  `
  const pure = resource('$:/pure.js', 'exports.value = {}', precompiledModuleMimeType)
  const mixed = resource('$:/mixed.js', `exports.default = require('${id}').default`, precompiledModuleMimeType)
  const catalog = (script: string) => createRecordCatalog([resource(compilerId, script), consumer, pure, mixed])
  const loader = new RuntimeModuleLoader(catalog(source(1)))
  try {
    const stable = await loader.import(pure.id)
    expect((await loader.import(mixed.id)).default).toBe(1)
    const update = await loader.update(catalog(source(2)))
    expect(update.invalidated).toContain(id)
    expect(update.invalidated).toContain(mixed.id)
    expect(update.invalidated).not.toContain(pure.id)
    expect((await loader.import(mixed.id)).default, '源码依赖变化向预编译入口传播').toBe(2)
    await expect(loader.update(catalog(`${source(99)};throw new Error('compiler failed')`))).rejects.toThrow(
      /Failed to load/
    )
    await expect(loader.import(mixed.id)).rejects.toThrow(/Failed to load/)
    await loader.update(catalog(source(3)))
    expect((await loader.import(mixed.id)).default, '编译器修复后重建之前失败的入口').toBe(3)
    expect(await loader.import(pure.id)).toBe(stable)
  } finally {
    await loader.close()
    getRuntimeInitializationApi().clear()
    getRuntimeApi().publishRuntimeCompiler(compiler)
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
    import.meta.hot.onDispose(async () => { await Promise.resolve(); globalThis.__runtimeFailedCleanup.cleaned = true })
    throw new Error('execution failed')
  `
    )
  ])
  try {
    await expect(loader.import('$:/core/failed-cleanup.js')).rejects.toThrow(/execution failed/)
    expect(state.cleaned, '部分执行失败也必须等待已登记的清理完成').toBe(true)
  } finally {
    await loader.close()
    delete globals.__runtimeFailedCleanup
  }
}

function createModuleRecord(id: string, text: string, mimeType = 'application/javascript'): ModuleResource {
  return {
    id,
    content: { mimeType, data: text }
  }
}

async function readResourceUrl(url: string): Promise<string> {
  return await (await fetch(url)).text()
}
