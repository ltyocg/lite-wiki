import { createRecordCatalog, createRuntimeModuleLoader, type ModuleResource, runtimeApi } from '@lite-wiki/runtime'
import { expect, test } from 'vitest'
import { ResourceStore } from '../resources.ts'
import { connectRuntimeResourceStore } from './hot-reload.ts'
import '../platform/compiler.ts'

const compiler = runtimeApi.readRuntimeCompiler()
const resource = (id: string, data: string, mimeType = 'application/javascript'): ModuleResource => ({
  id,
  content: { mimeType, data }
})
const makeLoader = (records: ModuleResource[], moduleAliases?: Record<string, string>) =>
  createRuntimeModuleLoader(createRecordCatalog(records, { moduleAliases }), { runtimeCompiler: compiler })

test('Runtime Resource Store 连接的资源同步与别名更新', async () => {
  const dep = resource('$:/dependencies/dep.js', 'export default 1')
  const other = resource('$:/dependencies/other.js', 'export default 8')
  const entry = resource('$:/core/entry.js', 'import value from \'dep\'; export default value * 2')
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
    expect((await loader.import(entry.id)).default).toBe(2)
    store.writeResource(dep.id, {
      content: { mimeType: 'application/javascript', data: 'export default 3' },
      fields: {}
    })
    await connection.whenIdle()
    expect((await loader.import(entry.id)).default).toBe(6)
    expect(events).toStrictEqual(['before', 'reload', 'after'])
    store.deleteResource(dep.id)
    await connection.whenIdle()
    expect((await loader.import(entry.id)).default, '删除覆盖后立即使用原始依赖').toBe(2)
    const count = events.length
    store.writeResource(entry.id, { content: entry.content, fields: { title: '仅元数据变化' } })
    await connection.whenIdle()
    expect(events.length).toBe(count)
    store.writeBundle(bundle.id, { ...bundle, moduleAliases: { dep: other.id } })
    await connection.whenIdle()
    expect((await loader.import(entry.id)).default, '别名变化不需要源码同时变化').toBe(16)
  } finally {
    connection.dispose()
    await loader.dispose()
  }
})
