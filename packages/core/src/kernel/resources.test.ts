import { expect, test } from 'vitest'
import { resolveFixtureResourceBundle } from '../../../../scripts/lib/resource-bundles.ts'
import {
  type CoreResourceBundle,
  createResourceBundleSnapshot,
  type DependencyResourceBundle,
  isResourceBundle,
  type PluginResourceBundle,
  type Resource,
  type ResourceBundle,
  type ResourceBundleWrite,
  type ResourceListener,
  ResourceStore
} from './resources.ts'

function resource(
  id: string,
  data: string,
  mimeType = 'text/plain',
  readonly = true,
  fields: Resource['fields'] = {}
): Resource {
  return {
    id,
    readonly,
    content: { mimeType, data },
    fields
  }
}

test('Store 修订号只随生效变更递增，且在通知前更新', () => {
  const bundle = { id: 'workspace', bundleType: 'generic', entries: [resource('a', 'A'), resource('b', 'B')] }
  const store = new ResourceStore([bundle])
  const revisions: number[] = []
  store.subscribe(() => revisions.push(store.revision))

  expect(store.revision).toBe(0)
  store.writeBundle(bundle.id, bundle)
  expect(store.revision).toBe(0)

  store.writeResource('a', resource('a', 'override'))
  store.writeBundle(bundle.id, { ...bundle, entries: bundle.entries.toReversed() })
  expect(revisions).toEqual([1, 2])
  expect(store.revision).toBe(2)
  expect(new ResourceStore(store.exportItems()).revision).toBe(0)
})

test('Store 订阅由信号取消，已中止的信号不会建立订阅', () => {
  const store = new ResourceStore([])
  const first = new AbortController()
  const second = new AbortController()
  const calls: number[] = []
  const listener = () => calls.push(store.revision)
  store.subscribe(listener, { signal: first.signal })
  store.subscribe(listener, { signal: second.signal })
  store.subscribe(() => calls.push(-1), { signal: AbortSignal.abort() })
  store.writeResource('a', resource('a', 'A'))
  first.abort()
  store.writeResource('b', resource('b', 'B'))
  second.abort()
  store.writeResource('c', resource('c', 'C'))
  expect(calls).toStrictEqual([1, 1, 2])
})

test('普通写入也必须维持全局别名的引用与唯一性', () => {
  const entry = resource('entry', 'code')
  const store = new ResourceStore([
    { id: 'bundle', bundleType: 'generic', entries: [entry], moduleAliases: { alias: entry.id } }
  ])
  const events: unknown[] = []
  store.subscribe((event) => events.push(event))
  const before = store.exportItems()
  const another = resource('another', 'code')
  expect(() =>
    store.writeBundle('another-bundle', {
      bundleType: 'generic',
      entries: [another],
      moduleAliases: { alias: another.id }
    })
  ).toThrow(/Module alias conflict/)
  expect(() => store.writeResource('alias', another)).toThrow(/Module alias conflicts with a resource ID/)
  expect(() => store.removeResourceFromBundle('bundle', entry.id)).toThrow(/Module alias points outside the Bundle/)
  expect(store.exportItems()).toStrictEqual(before)
  expect(store.revision).toBe(0)
  expect(events).toEqual([])
})

test('批量写入在校验失败时不改变索引或快照，成功时订阅只看到完整结果', () => {
  const bundle = {
    id: 'workspace',
    bundleType: 'generic',
    entries: [resource('a', 'A', 'text/plain', false), resource('b', 'B', 'text/plain', false)]
  }
  const store = new ResourceStore([bundle, resource('loose', 'existing', 'text/plain', false)])
  const before = store.exportItems()
  const events: Parameters<ResourceListener>[0][] = []
  store.subscribe((event) => {
    events.push(event)
    expect(store.getBundle(bundle.id)?.entries.map(({ content }) => content.data)).toEqual(['A2'])
    expect(store.getResource('c')?.content.data).toBe('C')
  })

  expect(() =>
    store.applyChanges([
      { type: 'write-resource', id: 'a', write: resource('a', 'discarded') },
      {
        type: 'write-bundle',
        id: 'other',
        write: { bundleType: 'generic', entries: [resource('loose', 'duplicate', 'text/plain', false)] }
      }
    ])
  ).toThrow(/Duplicate Resource version: loose/)
  expect(store.exportItems()).toStrictEqual(before)
  expect(store.getResource('a')?.content.data).toBe('A')
  expect(store.revision).toBe(0)
  expect(events).toHaveLength(0)

  store.applyChanges([
    { type: 'write-resource', id: 'a', write: resource('a', 'A2') },
    { type: 'delete-resource', id: 'b' },
    { type: 'write-resource', id: 'c', write: resource('c', 'C') }
  ])
  expect(store.revision).toBe(1)
  expect(events).toHaveLength(1)
  expect(events[0].bundleIds).toEqual([bundle.id])
  expect(events[0].changes.map(({ id }) => id)).toEqual(['a', 'b', 'c'])
})

test('只读基础版本的物理变化也通知 Bundle，撤销覆盖后读取新版本', () => {
  const bundle = { id: 'bundle', bundleType: 'generic', entries: [resource('a', 'A')] }
  const store = new ResourceStore([bundle, resource('a', 'override', 'text/plain', false)])
  const events: Parameters<ResourceListener>[0][] = []
  store.subscribe((event) => events.push(event))

  store.writeBundle(bundle.id, { ...bundle, entries: [resource('a', 'new base')] })
  expect(events).toEqual([{ changes: [], bundleIds: [bundle.id] }])
  expect(store.getBundle(bundle.id)?.entries[0].content.data).toBe('override')
  expect(store.getResourceVersions('a').map(({ content }) => content.data)).toEqual(['new base', 'override'])

  store.deleteResource('a')
  expect(store.getBundle(bundle.id)?.entries[0].content.data).toBe('new base')
  expect(events[1].bundleIds).toEqual([bundle.id])
})

test('Bundle 写入只采纳声明字段，隔离输入与返回值中的嵌套数据', () => {
  const store = new ResourceStore([])
  const write: ResourceBundleWrite & { readonly: boolean; extra: string } = {
    bundleType: 'dependency',
    title: 'fixture',
    version: '1',
    entries: [resource('$:/dependencies/fixture.js', 'export default 1', 'application/javascript')],
    moduleAliases: { fixture: '$:/dependencies/fixture.js' },
    readonly: true,
    extra: '忽略'
  }
  const bundle = store.writeBundle('$:/dependencies/fixture', write)
  expect(bundle.readonly).toBeUndefined()
  expect(bundle).not.toHaveProperty('extra')
  write.entries[0].content.data = 'changed input'
  Object.assign(write.moduleAliases!, { fixture: 'changed input alias' })
  bundle.entries[0].content.data = 'changed output'
  Object.assign(bundle.moduleAliases!, { fixture: 'changed output alias' })
  expect(store.getBundle(bundle.id)?.entries[0].content.data).toBe('export default 1')
  expect(store.getBundle(bundle.id)?.moduleAliases).toEqual({ fixture: '$:/dependencies/fixture.js' })
})

test('插件 Bundle 的布尔 enabled 必须显式提供，并随快照和写入保留', () => {
  const id = '$:/plugins/fixture'
  const entry = resource(`${id}/lifecycle.js`, 'export default { activate() {} }', 'application/javascript')
  const bundle: Omit<PluginResourceBundle, 'enabled'> = {
    id,
    bundleType: 'plugin',
    title: 'fixture',
    manifest: { id: 'fixture', version: '1', activate: entry.id, pluginDependencies: [] },
    entries: [entry]
  }
  expect(() => ResourceStore.fromSnapshot([bundle])).toThrow(/enabled must be a boolean/)
  expect(() => ResourceStore.fromSnapshot([{ ...bundle, enabled: 'false' }])).toThrow(/enabled must be a boolean/)

  const store = ResourceStore.fromSnapshot([{ ...bundle, enabled: false }])
  expect(store.getBundle(id)).toMatchObject({ enabled: false })
  store.writeBundle(id, { ...bundle, enabled: true })
  expect(ResourceStore.fromSnapshot(store.exportItems()).getBundle(id)).toMatchObject({ enabled: true })
})

test('仅有主界面入口的插件不需要激活资源，但声明的入口必须随 Bundle 交付', () => {
  const id = '$:/plugins/fixture'
  const entry = resource(`${id}/lifecycle.js`, 'export default { activate() {} }', 'application/javascript')
  const ui = resource(`${id}/ui.js`, 'export default { mount() {} }', 'application/javascript')
  const bundle: PluginResourceBundle = {
    id,
    bundleType: 'plugin',
    title: 'fixture',
    enabled: false,
    manifest: { id: 'fixture', version: '1', ui: ui.id, pluginDependencies: [] },
    entries: [ui]
  }
  expect(() => ResourceStore.fromSnapshot([{ ...bundle, entries: [] }])).toThrow(
    `Plugin Manifest resource is missing: ${ui.id}`
  )
  expect(() =>
    ResourceStore.fromSnapshot([{ ...bundle, manifest: { ...bundle.manifest, activate: entry.id } }])
  ).toThrow(`Plugin Manifest resource is missing: ${entry.id}`)
  const store = ResourceStore.fromSnapshot([bundle])
  expect(store.getBundle(id)).toMatchObject({ manifest: { ui: ui.id }, enabled: false })
})

test.each(['activate', 'prepare', 'html', 'ui', 'contentModules'] as const)(
  '插件的 %s 不能由包外同名资源补足',
  (field) => {
    const id = '$:/plugins/fixture'
    const path = `${id}/${field === 'prepare' || field === 'activate' ? 'lifecycle' : field}.js`
    const store = new ResourceStore([resource(path, '', 'application/javascript')])
    const write: ResourceBundleWrite = {
      bundleType: 'plugin',
      title: 'fixture',
      enabled: true,
      entries: [],
      manifest: { id: 'fixture', version: '1', pluginDependencies: [], [field]: path }
    }
    expect(() => store.writeBundle(id, write)).toThrow(`Plugin Manifest resource is missing: ${path}`)
    expect(store.getBundle(id)).toBeNull()
    expect(store.revision).toBe(0)
  }
)

test('插件 Worker 的脚本类型在普通提交时也会校验，失败不发布整批改动', () => {
  const id = '$:/plugins/fixture'
  const worker = { entry: `${id}/worker.js`, modules: [`${id}/task.js`] }
  const bundle: PluginResourceBundle = {
    id,
    bundleType: 'plugin',
    title: 'fixture',
    enabled: true,
    entries: [worker.entry, ...worker.modules].map((path) => resource(path, '', 'application/javascript', false)),
    manifest: { id: 'fixture', version: '1', pluginDependencies: [], worker }
  }
  const store = new ResourceStore([bundle])
  const events: unknown[] = []
  store.subscribe((event) => events.push(event))
  for (const path of [worker.entry, ...worker.modules]) {
    expect(() =>
      store.applyChanges([
        { type: 'write-resource', id: 'other', write: resource('other', 'changed') },
        { type: 'write-resource', id: path, write: resource(path, 'invalid') }
      ])
    ).toThrow(`Plugin Worker script is missing or not JavaScript: ${path}`)
  }
  expect(store.exportItems()).toStrictEqual([bundle])
  expect(store.revision).toBe(0)
  expect(events).toEqual([])
})

test('Resource Store 的全局 ID 覆盖、Bundle 读取、Bundle 写入和直接 StoreItem[] 导出', () => {
  const originalBundle: CoreResourceBundle = {
    id: '$:/core',
    readonly: true,
    bundleType: 'core',
    entries: [resource('$:/core/main.ts', 'original', 'text/typescript', true)]
  }

  const store = new ResourceStore([originalBundle])
  const dependencyBundle: DependencyResourceBundle = {
    id: '$:/dependencies/dep',
    readonly: true,
    bundleType: 'dependency',
    title: 'dep',
    version: 'test',
    moduleAliases: { dep: '$:/dependencies/dep.js', 'dep/index': '$:/dependencies/dep.js' },
    entries: [resource('$:/dependencies/dep.js', 'export default 1', 'application/javascript')]
  }
  const dependencyStore = new ResourceStore([dependencyBundle])
  expect(dependencyStore.getResource('$:/dependencies/dep.js')?.content.data).toBe('export default 1')
  expect(dependencyStore.exportItems()).toStrictEqual([dependencyBundle])

  const snapshotModule = { id: '$:/core/main.ts', content: { mimeType: 'text/typescript', data: 'snapshot' } }
  const rawSnapshot = [
    {
      ...originalBundle,
      entries: [snapshotModule]
    },
    dependencyBundle,
    { id: 'snapshot-text', content: { mimeType: 'text/plain', data: 'loose' } }
  ]
  const rawSnapshotJson = JSON.stringify(rawSnapshot)
  const snapshotStore = ResourceStore.fromSnapshot(rawSnapshot)
  expect(snapshotStore.getResource('$:/core/main.ts')?.fields).toStrictEqual({})
  expect(snapshotStore.getResource('snapshot-text')?.fields).toStrictEqual({})
  expect(snapshotStore.getBundle(dependencyBundle.id)).toStrictEqual(dependencyBundle)
  expect(JSON.stringify(rawSnapshot)).toBe(rawSnapshotJson)
  snapshotModule.content.data = 'mutated'
  expect(snapshotStore.getResource('$:/core/main.ts')?.content.data).toBe('snapshot')
  expect(() => ResourceStore.fromSnapshot({})).toThrow(/Store items must be an array/)
  expect(() => ResourceStore.fromSnapshot([null])).toThrow(/Invalid Store item/)
  expect(() => ResourceStore.fromSnapshot([{ id: 'invalid', bundleType: 'generic' }])).toThrow(
    'Invalid ResourceBundle: invalid'
  )
  expect(() => ResourceStore.fromSnapshot([{ id: Symbol(), bundleType: 'generic' }])).toThrow(/Invalid ResourceBundle/)
  expect(() => ResourceStore.fromSnapshot([{ id: 'invalid', content: {} }])).toThrow(/Invalid Resource/)
  for (const fields of [null, [], 'invalid', 1, false]) {
    expect(() =>
      ResourceStore.fromSnapshot([{ id: 'invalid', content: { mimeType: 'text/plain', data: '' }, fields }])
    ).toThrow(/Invalid Resource/)
  }
  expect(() => ResourceStore.fromSnapshot([{ ...originalBundle, entries: [originalBundle] }])).toThrow(
    /ResourceBundle entries cannot be nested/
  )
  expect(() =>
    ResourceStore.fromSnapshot([{ ...dependencyBundle, moduleAliases: { dep: '$:/dependencies/missing.js' } }])
  ).toThrow(/Module alias points outside the Bundle/)
  expect(() =>
    createResourceBundleSnapshot(
      [
        resource('$:/dependencies/dep.js', 'export default 1', 'application/javascript'),
        resource('$:/dependencies/other.js', 'export default 2', 'application/javascript')
      ],
      (entry) => ({ ...dependencyBundle, moduleAliases: { dep: entry.id }, entries: [] })
    )
  ).toThrow(/Module alias conflict/)
  expect(() => {
    const invalidBundle: DependencyResourceBundle = {
      ...dependencyBundle,
      moduleAliases: { dep: '$:/dependencies/missing.js' }
    }
    return new ResourceStore([invalidBundle])
  }).toThrow(/Module alias points outside the Bundle/)
  expect(() => {
    const invalidBundle: DependencyResourceBundle = {
      ...dependencyBundle,
      moduleAliases: { ' ': '$:/dependencies/dep.js' }
    }
    return new ResourceStore([invalidBundle])
  }).toThrow(/Invalid module alias/)
  expect(() => {
    const invalidBundle: DependencyResourceBundle = {
      ...dependencyBundle,
      moduleAliases: { '$:/dependencies/dep.js': 'dep' }
    }
    return new ResourceStore([invalidBundle])
  }).toThrow(/Module alias points outside the Bundle/)
  expect(store.get('$:/core')?.id).toBe('$:/core')
  expect(store.getResource('$:/core/main.ts')?.content.data).toBe('original')
  expect(store.getBundle('$:/core')?.entries[0]?.id).toBe('$:/core/main.ts')

  store.writeResource('$:/core/main.ts', {
    content: { mimeType: 'text/typescript', data: 'shadow' },
    fields: { resourceType: 'module' }
  })
  expect(store.getResource('$:/core/main.ts')?.content.data).toBe('shadow')
  expect(store.getResourceVersions('$:/core/main.ts').map(({ readonly }) => readonly)).toStrictEqual([true, undefined])
  expect(store.getBundle('$:/core')?.entries[0]?.content.data).toBe('shadow')

  const rawItems = store.exportItems()
  const rawBundle = rawItems.find((item): item is ResourceBundle => isResourceBundle(item) && item.id === '$:/core')
  expect(rawBundle?.entries[0]?.content.data).toBe('original')
  expect(
    rawItems.some((item) => !isResourceBundle(item) && item.id === '$:/core/main.ts' && item.readonly !== true)
  ).toBe(true)

  store.deleteResource('$:/core/main.ts')
  expect(store.getResource('$:/core/main.ts')?.content.data).toBe('original')
  expect(() => store.deleteResource('$:/core/main.ts')).toThrow(/Readonly Resource cannot be deleted/)
  expect(() =>
    store.writeBundle('$:/core', {
      bundleType: 'core',
      entries: []
    })
  ).toThrow(/Readonly ResourceBundle cannot be modified or shadowed/)

  const writableBundle = store.writeBundle('workspace', {
    bundleType: 'generic',
    title: 'Workspace',
    entries: []
  })
  expect(writableBundle.readonly).toBe(undefined)
  store.addResourceToBundle('workspace', {
    id: 'workspace/a.txt',
    content: { mimeType: 'text/plain', data: 'a' },
    fields: {}
  })
  expect(store.getResource('workspace/a.txt')?.content.data).toBe('a')
  store.writeResource('workspace/a.txt', {
    content: { mimeType: 'text/plain', data: 'updated' },
    fields: { resourceType: 'asset' }
  })
  expect(store.getResource('workspace/a.txt')?.content.data).toBe('updated')
  store.removeResourceFromBundle('workspace', 'workspace/a.txt')
  expect(store.getResource('workspace/a.txt')).toBe(null)
  store.deleteBundle('workspace')
  expect(store.getBundle('workspace')).toBe(null)

  const crossContainerStore = new ResourceStore([
    {
      id: 'base.txt',
      readonly: true,
      content: { mimeType: 'text/plain', data: 'base' },
      fields: {}
    },
    {
      id: 'other',
      readonly: false,
      bundleType: 'generic',
      entries: []
    }
  ])
  crossContainerStore.addResourceToBundle('other', {
    id: 'base.txt',
    content: { mimeType: 'text/plain', data: 'cross-container shadow' },
    fields: {}
  })
  expect(crossContainerStore.getResource('base.txt')?.content.data).toBe('cross-container shadow')
  expect(crossContainerStore.getBundle('other')?.entries[0]?.id).toBe('base.txt')

  expect(
    () =>
      new ResourceStore([
        resource('duplicate', 'one', 'text/plain', false),
        resource('duplicate', 'two', 'text/plain', false)
      ])
  ).toThrow(/Duplicate Resource version/)
  expect(
    () =>
      new ResourceStore([
        { id: 'same', readonly: false, bundleType: 'generic', entries: [] },
        resource('same', 'resource')
      ])
  ).toThrow(/Resource id is occupied by a ResourceBundle/)

  const bundledItems = createResourceBundleSnapshot(
    [
      resource('$:/dependencies/react.js', 'react', 'application/javascript', true, {
        resourceType: 'module'
      }),
      resource('$:/core/main.ts', 'main', 'text/typescript', true)
    ],
    resolveFixtureResourceBundle
  )
  expect(bundledItems.some(isResourceBundle)).toBe(true)
  const restoredStore = new ResourceStore(bundledItems)
  expect(restoredStore.getResource('$:/dependencies/react.js')?.content.data).toBe('react')
  expect(restoredStore.listResources().length).toBe(2)
  expect(restoredStore.listBundles().length).toBe(2)

  const isolated = restoredStore.getResource('$:/core/main.ts')
  if (!isolated) throw new Error('未读取到资源。')
  isolated.content.data = 'mutated'
  expect(restoredStore.getResource('$:/core/main.ts')?.content.data).toBe('main')
})
