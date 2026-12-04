// @vitest-environment jsdom

import '../../core/src/platform/compiler.ts'
import { type ModuleResource, runtimeApi, systemMainPath } from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { expect, test, vi } from 'vitest'
import { installAttributeStyleMapStub } from '../../../scripts/lib/dom-stubs.ts'
import { applicationRuntimeContext } from '../../core/src/application/runtime.ts'

test('Boot 入口从快照初始化 Runtime Bridge、最小资源目录与应用上下文', async () => {
  const bridgeItems = [
    {
      id: '$:/core',
      bundleType: 'core',
      entries: [
        createModuleRecord(
          systemMainPath,
          "import value from 'dep'\nexport { value }\nexport default function start() {}"
        ),
        createModuleRecord('$:/core/value.js', 'export default 2'),
        { ...createModuleRecord('$:/core/metadata.js', 'export default 3'), fields: { resourceType: 'module' } }
      ]
    },
    {
      id: '$:/dependencies/dep',
      bundleType: 'dependency',
      title: 'dep',
      version: 'test',
      moduleAliases: { dep: '$:/dependencies/dep.js' },
      entries: [{ ...createModuleRecord('$:/dependencies/dep.js', 'export default 4'), readonly: true }]
    },
    createModuleRecord('$:/dependencies/dep.js', 'export default 11'),
    { id: 'runtime-text', content: { mimeType: 'text/plain', data: 'text without fields' } }
  ]
  await initializeBootBridge(bridgeItems)
  expect(runtimeApi.readStoreItems()).toStrictEqual(bridgeItems)
  expect((await runtimeApi.readRuntimeLoader().import(systemMainPath)).value).toBe(11)
  for (const record of runtimeApi.readRuntimeRecords())
    expect(Object.keys(record).sort()).toStrictEqual(['content', 'id'])
  const { resourceStore } = applicationRuntimeContext
  expect(resourceStore.getResource('$:/core/value.js')?.fields).toStrictEqual({})
  expect(resourceStore.getResource('runtime-text')?.fields).toStrictEqual({})
  expect(resourceStore.getResource('$:/core/metadata.js')?.fields).toStrictEqual({ resourceType: 'module' })
  expect(resourceStore.getResource('$:/dependencies/dep.js')?.content.data).toBe('export default 11')
  expect(runtimeApi.readStoreItems()).toStrictEqual(bridgeItems)

  // 准备完成后改动快照不影响 Runtime 拿到的资源目录（content 浅拷贝）
  ;(bridgeItems[3] as ModuleResource).content.data = 'mutated after preparation'
  expect(runtimeApi.readRuntimeRecords().find((record) => record.id === 'runtime-text')?.content.data).toBe(
    'text without fields'
  )
})

test('非数组快照渲染启动错误而不是静默失败', async () => {
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await withStoreSnapshot({}, async () => {
      // 以带 query 的说明符重新执行入口模块，让副作用在非数组快照上再跑一次
      const invalidStoreEntry = './index.ts?invalid-store'
      await import(invalidStoreEntry)
      expect(document.querySelector('pre[data-lite-wiki-bootstrap-error]')).not.toBe(null)
    })
  } finally {
    errorSpy.mockRestore()
  }
})

test('只有带服务端标记的页面才在初始化 Runtime 前追加远端物理快照', async () => {
  const text = { id: 'remote-text', content: { mimeType: 'text/plain', data: 'server contents' } }
  const fetchWiki = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify([text]), { headers: { ETag: '"version-a"' } }))
  const init = vi.spyOn(runtimeInitializationApi, 'set').mockImplementation(() => {})
  vi.stubGlobal('fetch', fetchWiki)
  const marker = document.createElement('meta')
  marker.name = 'lite-wiki-server'
  try {
    await withStoreSnapshot([createModuleRecord(systemMainPath, 'export default function start() {}')], async () => {
      const staticBoot = './index.ts?static-http'
      await import(staticBoot)
      expect(fetchWiki).not.toHaveBeenCalled()
      document.head.append(marker)
      const serverBoot = './index.ts?server-http'
      await import(serverBoot)
      expect(fetchWiki).toHaveBeenCalledExactlyOnceWith(new URL('/api/v1/wiki', document.URL), expect.any(Object))
      expect(marker.content).toBe('"version-a"')
      expect(init.mock.calls[1]?.[0]).toContainEqual(text)
    })
  } finally {
    marker.remove()
    init.mockRestore()
    vi.unstubAllGlobals()
  }
})

test('远端快照无法读取时显示启动错误，不把嵌入的内容作为回退', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })))
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  const marker = document.createElement('meta')
  marker.name = 'lite-wiki-server'
  document.head.append(marker)
  try {
    await withStoreSnapshot([], async () => {
      const serverBoot = './index.ts?server-http-error'
      await import(serverBoot)
      expect(marker.content).toBe('')
      expect(document.querySelector('[data-lite-wiki-bootstrap-error]')?.textContent).toContain('503')
    })
  } finally {
    marker.remove()
    errorSpy.mockRestore()
    vi.unstubAllGlobals()
  }
})

function createModuleRecord(id: string, text: string): ModuleResource {
  return {
    id,
    content: { mimeType: 'application/javascript', data: text }
  }
}

async function initializeBootBridge(items: unknown): Promise<void> {
  await withStoreSnapshot(items, async () => {
    await import('./index.ts')
    expect(document.querySelector('pre')).toBe(null)
  })
}

async function withStoreSnapshot(items: unknown, run: () => Promise<void>): Promise<void> {
  const store = document.createElement('script')
  store.setAttribute('data-lite-wiki', 'store')
  store.type = 'application/json'
  store.textContent = JSON.stringify(items)
  document.body.prepend(store)
  installAttributeStyleMapStub(document)
  try {
    await run()
  } finally {
    document.body.replaceChildren()
    Reflect.deleteProperty(Element.prototype, 'attributeStyleMap')
  }
}
