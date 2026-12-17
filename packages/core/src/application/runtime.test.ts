import { createRecordCatalog, getRuntimeApi, type ModuleResource, RuntimeModuleLoader } from '@lite-wiki/runtime'
import { getRuntimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { expect, test } from 'vitest'
import { ResourceStore } from '../kernel/resources.ts'
import { applicationRuntimeContext, refreshApplicationRuntimeContext } from './runtime.ts'
import '../platform/compiler.ts'

const compiler = getRuntimeApi().readRuntimeCompiler()
const resource = (id: string, data: string, mimeType = 'application/javascript'): ModuleResource => ({
  id,
  content: { mimeType, data }
})
const makeLoader = (records: ModuleResource[], moduleAliases?: Record<string, string>) =>
  new RuntimeModuleLoader(createRecordCatalog(records, moduleAliases), { runtimeCompiler: compiler })

test('Runtime Resource Store 连接的资源同步与别名更新', async () => {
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
  const initialStore = new ResourceStore([bundle, { ...entry, fields: {} }])
  const loader = makeLoader([entry, dep, other], bundle.moduleAliases)
  getRuntimeInitializationApi().set(initialStore.exportItems(), loader.catalog, loader)
  const controller = new AbortController()
  refreshApplicationRuntimeContext(controller.signal)
  const store = applicationRuntimeContext.resourceStore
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
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect((await loader.import(entry.id)).default).toBe(6)
    expect(events).toStrictEqual(['before', 'reload', 'after'])
    store.deleteResource(dep.id)
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect((await loader.import(entry.id)).default, '删除覆盖后立即使用原始依赖').toBe(2)
    const count = events.length
    store.writeResource(entry.id, { content: entry.content, fields: { title: '仅元数据变化' } })
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect(events.length).toBe(count)
    store.writeBundle(bundle.id, { ...bundle, moduleAliases: { dep: other.id } })
    await applicationRuntimeContext.hotUpdates.whenIdle()
    expect((await loader.import(entry.id)).default, '别名变化不需要源码同时变化').toBe(16)
  } finally {
    controller.abort()
    await loader.close()
  }
})
