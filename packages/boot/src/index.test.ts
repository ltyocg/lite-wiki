import '../../core/src/platform/compiler.ts'
import { type ModuleResource, runtimeApi, systemMainPath } from '@lite-wiki/runtime'
import { JSDOM } from 'jsdom'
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
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
  })
  try {
    await withDomWindow('<script data-lite-wiki="store" type="application/json">{}</script>', async (window) => {
      // 以带 query 的说明符重新执行入口模块，让副作用在非数组快照上再跑一次
      const invalidStoreEntry = './index.ts?invalid-store'
      await import(invalidStoreEntry)
      expect(window.document.querySelector('pre[data-lite-wiki-bootstrap-error]')).not.toBe(null)
    })
  } finally {
    errorSpy.mockRestore()
  }
})

function createModuleRecord(id: string, text: string): ModuleResource {
  return {
    id,
    content: { mimeType: 'application/javascript', data: text }
  }
}

async function initializeBootBridge(items: unknown): Promise<void> {
  await withDomWindow('<script data-lite-wiki="store" type="application/json"></script>', async (window) => {
    window.document.querySelector('script')!.textContent = JSON.stringify(items)
    await import('./index.ts')
    expect(window.document.querySelector('pre')).toBe(null)
  })
}

async function withDomWindow(html: string, run: (window: JSDOM['window']) => Promise<void>): Promise<void> {
  const dom = new JSDOM(html, { pretendToBeVisual: true })
  installAttributeStyleMapStub(dom.window.document)
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const originalCss = Object.getOwnPropertyDescriptor(globalThis, 'CSS')
  const originalAnimationFrame = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document })
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { escape: (value: string) => value } })
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    value: dom.window.requestAnimationFrame.bind(dom.window)
  })
  try {
    await run(dom.window)
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
    else Reflect.deleteProperty(globalThis, 'document')
    if (originalCss) Object.defineProperty(globalThis, 'CSS', originalCss)
    else Reflect.deleteProperty(globalThis, 'CSS')
    if (originalAnimationFrame) Object.defineProperty(globalThis, 'requestAnimationFrame', originalAnimationFrame)
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame')
    dom.window.close()
  }
}
