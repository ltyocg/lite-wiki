import { expect, test } from 'vitest'

test('导入 Core 并使用资源 Store 不发布 Runtime 桥接', async () => {
  const { ResourceStore } = await import('./index.ts')
  expect(ResourceStore.fromSnapshot([]).exportItems()).toStrictEqual([])
  for (const name of ['lite-wiki.runtime', 'lite-wiki.runtime.initialization']) {
    expect(Object.hasOwn(globalThis, Symbol.for(name))).toBe(false)
  }
})
